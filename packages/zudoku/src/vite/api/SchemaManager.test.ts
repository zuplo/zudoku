import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { OpenAPIV3_1 } from "openapi-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse as parseYaml } from "yaml";
import type { ConfigWithMeta } from "../../config/loader.js";
import type { Processor } from "../../config/validators/BuildSchema.js";
import { validateConfig } from "../../config/validators/ZudokuConfig.js";
import type { OpenAPIDocument } from "../../lib/oas/parser/index.js";
import { flattenAllOfProcessor } from "../../lib/util/flattenAllOfProcessor.js";
import invariant from "../../lib/util/invariant.js";
import { SchemaManager } from "./SchemaManager.js";

const mockSchema = {
  openapi: "3.0.0",
  info: {
    title: "Test API",
    version: "1.0.0",
  },
  paths: {},
};

describe("SchemaManager", () => {
  let tempDir: string;
  let storeDir: string;
  let baseConfig: ConfigWithMeta;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "zudoku-test-"));
    storeDir = path.join(tempDir, "store");
    baseConfig = {
      ...validateConfig({}),
      __meta: {
        rootDir: tempDir,
        moduleDir: path.join(tempDir, "node_modules"),
        mode: "module",
        dependencies: [],
        configPath: path.join(tempDir, "zudoku.config.ts"),
      },
    };
    await fs.mkdir(storeDir);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("should process schema and store it", async () => {
    const schemaPath = path.join(tempDir, "openapi.json");
    await fs.writeFile(schemaPath, JSON.stringify(mockSchema));

    const config: ConfigWithMeta = {
      ...baseConfig,
      apis: [{ type: "file", path: "test-api", input: schemaPath }],
    };

    const manager = new SchemaManager({ storeDir, config, processors: [] });

    await manager.processAllSchemas();

    const latestSchema = manager.getLatestSchema("test-api");
    expect(latestSchema).toBeDefined();
    expect(latestSchema?.version).toBe("1.0.0");
  });

  it("should handle multiple versions of the same schema", async () => {
    const schemaPath = path.join(tempDir, "openapi.json");
    const schemaPathV2 = path.join(tempDir, "openapi-v2.json");

    await fs.writeFile(schemaPath, JSON.stringify(mockSchema));
    await fs.writeFile(
      schemaPathV2,
      JSON.stringify({
        ...mockSchema,
        info: { ...mockSchema.info, version: "2.0.0" },
      }),
    );

    const config: ConfigWithMeta = {
      ...baseConfig,
      apis: [
        {
          type: "file",
          path: "test-api",
          input: [schemaPathV2, schemaPath], // v2 first, then v1
        },
      ],
    };

    const manager = new SchemaManager({ storeDir, config, processors: [] });

    await manager.processAllSchemas();

    const schemas = manager.getSchemasForPath("test-api");
    expect(schemas).toHaveLength(2);
    expect(schemas?.[0]?.version).toBe("2.0.0"); // v2 first
    expect(schemas?.[1]?.version).toBe("1.0.0"); // v1 second
  });

  it("publishes only explicitly configured APIs using the primary schema", async () => {
    const schemaPath = path.join(tempDir, "openapi.json");
    const schemaPathV2 = path.join(tempDir, "openapi-v2.json");
    const otherSchemaPath = path.join(tempDir, "other.json");
    await fs.writeFile(schemaPath, JSON.stringify(mockSchema));
    await fs.writeFile(
      schemaPathV2,
      JSON.stringify({
        ...mockSchema,
        info: { ...mockSchema.info, version: "2.0.0" },
      }),
    );
    await fs.writeFile(otherSchemaPath, JSON.stringify(mockSchema));

    const manager = new SchemaManager({
      storeDir,
      config: {
        ...baseConfig,
        basePath: "/docs",
        apis: [
          {
            type: "file",
            path: "test-api",
            input: [schemaPathV2, schemaPath],
            publish: { path: "/openapi.json" },
          },
          { type: "file", path: "other-api", input: otherSchemaPath },
        ],
      },
      processors: [],
    });

    await manager.processAllSchemas();

    const publications = manager.getPublishedSchemas();
    expect(publications).toHaveLength(1);
    expect(publications[0]).toMatchObject({
      apiPath: "test-api",
      urlPath: "/docs/openapi.json",
      mediaType: "application/json",
    });
    expect(JSON.parse(publications[0]?.content ?? "{}").info.version).toBe(
      "2.0.0",
    );
  });

  it("regenerates base-path-dependent outputs after reprocessing", async () => {
    const schemaPath = path.join(tempDir, "openapi.json");
    await fs.writeFile(schemaPath, JSON.stringify(mockSchema));
    const config: ConfigWithMeta = {
      ...baseConfig,
      basePath: "/docs",
      apis: {
        type: "file",
        path: "test-api",
        input: schemaPath,
        publish: { path: "/openapi.json" },
        options: {
          schemaDownload: { enabled: true },
        },
      },
    };
    const manager = new SchemaManager({
      storeDir,
      config,
      processors: [],
    });

    await manager.processAllSchemas();
    expect(manager.getPublishedSchemas()[0]?.urlPath).toBe(
      "/docs/openapi.json",
    );
    expect(manager.getLatestSchema("test-api")?.downloadUrl).toBe(
      "/docs/test-api/1.0.0/schema.json",
    );

    manager.config = { ...config, basePath: "/reference" };
    await manager.processAllSchemas();

    expect(manager.getPublishedSchemas()[0]?.urlPath).toBe(
      "/reference/openapi.json",
    );
    expect(manager.getLatestSchema("test-api")?.downloadUrl).toBe(
      "/reference/test-api/1.0.0/schema.json",
    );
  });

  it("publishes YAML with the matching media type", async () => {
    const schemaPath = path.join(tempDir, "openapi.json");
    await fs.writeFile(schemaPath, JSON.stringify(mockSchema));
    const manager = new SchemaManager({
      storeDir,
      config: {
        ...baseConfig,
        apis: {
          type: "file",
          path: "test-api",
          input: schemaPath,
          publish: { path: "/openapi.yaml" },
        },
      },
      processors: [],
    });

    await manager.processAllSchemas();

    const publication = manager.getPublishedSchemas()[0];
    expect(publication?.mediaType).toBe("application/yaml");
    expect(parseYaml(publication?.content ?? "").info.title).toBe("Test API");
  });

  it("rejects duplicate publication paths across APIs", async () => {
    const schemaPath = path.join(tempDir, "openapi.json");
    const secondSchemaPath = path.join(tempDir, "second-openapi.json");
    await fs.writeFile(schemaPath, JSON.stringify(mockSchema));
    await fs.writeFile(secondSchemaPath, JSON.stringify(mockSchema));
    const manager = new SchemaManager({
      storeDir,
      config: {
        ...baseConfig,
        apis: [
          {
            type: "file",
            path: "first-api",
            input: schemaPath,
            publish: { path: "/openapi.json" },
          },
          {
            type: "file",
            path: "second-api",
            input: secondSchemaPath,
            publish: { path: "/openapi.json" },
          },
        ],
      },
      processors: [],
    });

    await expect(manager.processAllSchemas()).rejects.toThrow(
      'OpenAPI publication path "/openapi.json" is configured by both "first-api" and "second-api"',
    );
  });

  it("reports agent-quality issues only when opted in", async () => {
    const schemaPath = path.join(tempDir, "openapi.json");
    await fs.writeFile(
      schemaPath,
      JSON.stringify({
        ...mockSchema,
        paths: {
          "/widgets": { get: { responses: { "200": { description: "OK" } } } },
        },
      }),
    );
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    const manager = new SchemaManager({
      storeDir,
      config: {
        ...baseConfig,
        apis: {
          type: "file",
          path: "test-api",
          input: schemaPath,
          publish: { path: "/openapi.json", agentQuality: true },
        },
      },
      processors: [],
    });

    await manager.processAllSchemas();

    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining(
        '[zudoku] Agent-quality audit for API "test-api" found',
      ),
    );
    warning.mockRestore();
  });

  it("should handle multiple versions with overridden path and label", async () => {
    const schemaPath = path.join(tempDir, "openapi.json");
    const schemaPathV2 = path.join(tempDir, "openapi-v2.json");

    await fs.writeFile(schemaPath, JSON.stringify(mockSchema));
    await fs.writeFile(
      schemaPathV2,
      JSON.stringify({
        ...mockSchema,
        info: { ...mockSchema.info, version: "2.0.0" },
      }),
    );

    const config: ConfigWithMeta = {
      ...baseConfig,
      apis: [
        {
          type: "file",
          path: "test-api",
          input: [
            { input: schemaPathV2, label: "2.0.0 (latest)", path: "latest" },
            schemaPath,
          ],
        },
      ],
    };

    const manager = new SchemaManager({ storeDir, config, processors: [] });

    await manager.processAllSchemas();

    const schemas = manager.getSchemasForPath("test-api");
    expect(schemas).toHaveLength(2);
    expect(schemas?.[0]?.version).toBe("2.0.0");
    expect(schemas?.[0]?.label).toBe("2.0.0 (latest)");
    expect(schemas?.[0]?.path).toBe("latest");
    expect(schemas?.[0]?.downloadUrl).toBe("/test-api/latest/schema.json");
    expect(schemas?.[1]?.version).toBe("1.0.0");
    expect(schemas?.[1]?.label).toBeUndefined();
    expect(schemas?.[1]?.path).toBe("1.0.0");
    expect(schemas?.[1]?.downloadUrl).toBe("/test-api/1.0.0/schema.json");
  });

  it("should handle overridden fileName", async () => {
    const schemaPath = path.join(tempDir, "openapi.json");

    await fs.writeFile(schemaPath, JSON.stringify(mockSchema));

    const config: ConfigWithMeta = {
      ...baseConfig,
      apis: [
        {
          type: "file",
          path: "test-api",
          input: [schemaPath],
          options: {
            schemaDownload: {
              fileName: "openapi",
            },
          },
        },
      ],
    };

    const manager = new SchemaManager({ storeDir, config, processors: [] });

    await manager.processAllSchemas();

    const schemas = manager.getSchemasForPath("test-api");
    expect(schemas).toHaveLength(1);
    expect(schemas?.[0]?.downloadUrl).toBe("/test-api/1.0.0/openapi.json");
  });

  it("should track processed files", async () => {
    const schemaPath = path.join(tempDir, "openapi.json");
    await fs.writeFile(schemaPath, JSON.stringify(mockSchema));

    const config: ConfigWithMeta = {
      ...baseConfig,
      apis: [{ type: "file", path: "test-api", input: schemaPath }],
    };

    const manager = new SchemaManager({ storeDir, config, processors: [] });

    await manager.processAllSchemas();

    expect(manager.getAllTrackedFiles().length).toBeGreaterThan(0);
    expect(manager.getAllTrackedFiles()).toContain(schemaPath);
  });

  it("should preserve $refs outside allOf while flattening allOf", async () => {
    const schemaWithRefs = {
      openapi: "3.0.0",
      info: { title: "Test API", version: "1.0.0" },
      paths: {
        "/items": {
          get: {
            responses: {
              "200": {
                description: "Success",
                content: {
                  "application/json": {
                    // This $ref should be preserved (not inside allOf)
                    schema: { $ref: "#/components/schemas/Item" },
                  },
                },
              },
            },
          },
        },
      },
      components: {
        schemas: {
          Base: { type: "object", properties: { id: { type: "string" } } },
          Item: {
            // allOf with $ref should be flattened
            allOf: [
              { $ref: "#/components/schemas/Base" },
              { type: "object", properties: { name: { type: "string" } } },
            ],
          },
          Container: {
            type: "object",
            // This $ref should be preserved (not inside allOf)
            properties: { item: { $ref: "#/components/schemas/Base" } },
          },
        },
      },
    } satisfies OpenAPIV3_1.Document;

    const schemaPath = path.join(tempDir, "openapi.json");
    await fs.writeFile(schemaPath, JSON.stringify(schemaWithRefs));

    const config: ConfigWithMeta = {
      ...baseConfig,
      apis: [{ type: "file", path: "test-api", input: schemaPath }],
    };

    const manager = new SchemaManager({
      storeDir,
      config,
      processors: [flattenAllOfProcessor],
    });

    await manager.processAllSchemas();
    const schemas = manager.getSchemasForPath("test-api");
    invariant(schemas?.[0]?.importKey, "Processed schema not found");
    const generatedCode = await fs.readFile(schemas[0].importKey, "utf-8");

    expect(generatedCode).toContain("__refMap");
    expect(generatedCode).toContain("#/components/schemas/Base");
    expect(generatedCode).toContain("#/components/schemas/Item");
    expect(generatedCode).not.toContain('"allOf"');
  });

  it("should flatten allOf with $refs nested inside oneOf variants", async () => {
    // Simulates bundle() output: shared base is inlined at oneOf/0/allOf/0 and
    // referenced via $ref from oneOf/1/allOf/0. After flattening, allOf/0 is
    // gone, so the $ref must be resolved before flattening or generateCode throws.
    const schema = {
      openapi: "3.1.0",
      info: { title: "Test API", version: "1.0.0" },
      components: {
        schemas: {
          Result: {
            oneOf: [
              {
                allOf: [
                  { type: "object", properties: { id: { type: "string" } } },
                  { type: "object", properties: { a: { type: "string" } } },
                ],
              },
              {
                allOf: [
                  { $ref: "#/components/schemas/Result/oneOf/0/allOf/0" },
                  { type: "object", properties: { b: { type: "string" } } },
                ],
              },
            ],
          },
        },
      },
    } satisfies OpenAPIV3_1.Document;

    const schemaPath = path.join(tempDir, "openapi.json");
    await fs.writeFile(schemaPath, JSON.stringify(schema));

    const manager = new SchemaManager({
      storeDir,
      config: {
        ...baseConfig,
        apis: [{ type: "file", path: "test-api", input: schemaPath }],
      },
      processors: [flattenAllOfProcessor],
    });

    await expect(manager.processAllSchemas()).resolves.not.toThrow();

    const oneOf =
      manager.getLatestSchema("test-api")?.schema.components?.schemas?.Result
        ?.oneOf;
    expect(oneOf?.[1]).not.toHaveProperty("allOf");
    expect(oneOf?.[1]).not.toHaveProperty("$ref");
    expect(oneOf?.[1]?.properties).toHaveProperty("id");
  });

  it("should split same file into multiple versions using query params", async () => {
    const schemaPath = path.join(tempDir, "openapi.json");
    await fs.writeFile(
      schemaPath,
      JSON.stringify({
        openapi: "3.0.0",
        info: { title: "Test API", version: "1.0.0" },
        paths: {
          "/v1/users": { get: { responses: { "200": { description: "OK" } } } },
          "/v1/posts": { get: { responses: { "200": { description: "OK" } } } },
          "/v2/users": { get: { responses: { "200": { description: "OK" } } } },
        },
      }),
    );

    const filterByPrefix: Processor = ({ schema, params }) => {
      const prefix = params.prefix;
      if (!prefix) return schema;
      return {
        ...schema,
        paths: Object.fromEntries(
          Object.entries(schema.paths ?? {}).filter(([p]) =>
            p.startsWith(prefix),
          ),
        ),
      } satisfies OpenAPIDocument;
    };

    const config: ConfigWithMeta = {
      ...baseConfig,
      apis: [
        {
          type: "file",
          path: "test-api",
          input: [`${schemaPath}?prefix=/v1`, `${schemaPath}?prefix=/v2`],
        },
      ],
    };

    const manager = new SchemaManager({
      storeDir,
      config,
      processors: [filterByPrefix],
    });

    await manager.processAllSchemas();

    const schemas = manager.getSchemasForPath("test-api");
    expect(schemas).toHaveLength(2);

    expect(schemas?.[0]?.inputPath).toBe(schemaPath);
    expect(schemas?.[1]?.inputPath).toBe(schemaPath);
    expect(schemas?.[0]?.params).toEqual({ prefix: "/v1" });
    expect(schemas?.[1]?.params).toEqual({ prefix: "/v2" });

    expect(schemas?.[0]?.importKey).not.toBe(schemas?.[1]?.importKey);

    // Auto-generated version paths are unique when using query params
    expect(schemas?.[0]?.path).not.toBe(schemas?.[1]?.path);
    // Auto-generated labels from param values
    expect(schemas?.[0]?.label).toBe("/v1");
    expect(schemas?.[1]?.label).toBe("/v2");

    const v1Paths = Object.keys(schemas?.[0]?.schema.paths ?? {});
    const v2Paths = Object.keys(schemas?.[1]?.schema.paths ?? {});
    expect(v1Paths).toEqual(["/v1/users", "/v1/posts"]);
    expect(v2Paths).toEqual(["/v2/users"]);

    expect(manager.getSchemaImports()).toHaveLength(2);

    // Param variants have unique download URLs
    expect(schemas?.[0]?.downloadUrl).not.toBe(schemas?.[1]?.downloadUrl);
    // Download URLs are .json for param variants
    expect(schemas?.[0]?.downloadUrl).toMatch(/\.json$/);

    // Processed JSON files are written to disk for param variants
    expect(schemas?.[0]?.processedJsonPath).toBeTruthy();
    invariant(schemas?.[0]?.processedJsonPath, "Processed JSON path not found");
    const downloadedJson = JSON.parse(
      await fs.readFile(schemas[0].processedJsonPath, "utf-8"),
    );
    expect(Object.keys(downloadedJson.paths)).toEqual([
      "/v1/users",
      "/v1/posts",
    ]);
  });

  it("should reprocess all param variants when file changes", async () => {
    const schemaPath = path.join(tempDir, "openapi.json");
    await fs.writeFile(schemaPath, JSON.stringify(mockSchema));

    const config: ConfigWithMeta = {
      ...baseConfig,
      apis: [
        {
          type: "file",
          path: "test-api",
          input: [`${schemaPath}?prefix=/v1`, `${schemaPath}?prefix=/v2`],
        },
      ],
    };

    const manager = new SchemaManager({ storeDir, config, processors: [] });
    await manager.processAllSchemas();

    const filesToReprocess = manager.getFilesToReprocess(schemaPath);
    expect(filesToReprocess).toHaveLength(2);
    expect(filesToReprocess).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ params: { prefix: "/v1" } }),
        expect.objectContaining({ params: { prefix: "/v2" } }),
      ]),
    );
  });

  it("should resolve $dynamicRef and $dynamicAnchor in OpenAPI 3.1 schemas", async () => {
    const dynamicSchema = {
      openapi: "3.1.0",
      info: { title: "Dynamic Ref API", version: "1.0.0" },
      paths: {
        "/users": {
          get: {
            responses: {
              "200": {
                description: "Paged users",
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/UserPagedResponse" },
                  },
                },
              },
            },
          },
        },
        "/orders": {
          get: {
            responses: {
              "200": {
                description: "Paged orders",
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/OrderPagedResponse" },
                  },
                },
              },
            },
          },
        },
      },
      components: {
        schemas: {
          User: {
            type: "object",
            properties: {
              id: { type: "string" },
              email: { type: "string" },
            },
          },
          Order: {
            type: "object",
            properties: {
              orderId: { type: "string" },
              amount: { type: "number" },
            },
          },
          PagedResponse: {
            type: "object",
            $defs: {
              item: {
                $dynamicAnchor: "item",
                type: "object",
              },
            },
            properties: {
              data: {
                type: "array",
                items: { $dynamicRef: "#item" },
              },
              total: { type: "integer" },
            },
          },
          UserPagedResponse: {
            $ref: "#/components/schemas/PagedResponse",
            $defs: {
              item: {
                $dynamicAnchor: "item",
                $ref: "#/components/schemas/User",
              },
            },
          },
          OrderPagedResponse: {
            $defs: {
              item: {
                $dynamicAnchor: "item",
                $ref: "#/components/schemas/Order",
              },
            },
            allOf: [
              { $ref: "#/components/schemas/PagedResponse" },
              {
                type: "object",
                properties: {
                  currency: { type: "string" },
                },
              },
            ],
          },
        },
      },
    };

    const schemaPath = path.join(tempDir, "openapi-dynamic.json");
    await fs.writeFile(schemaPath, JSON.stringify(dynamicSchema));

    const manager = new SchemaManager({
      storeDir,
      config: {
        ...baseConfig,
        apis: [{ type: "file", path: "dynamic-api", input: schemaPath }],
      },
      processors: [],
    });

    await manager.processAllSchemas();

    const latest = manager.getLatestSchema("dynamic-api");
    invariant(latest, "Processed schema not found");

    const schemas = latest.schema.components?.schemas as Record<string, any>;
    expect(schemas.UserPagedResponse.properties.data.items).toEqual({
      $ref: "#/components/schemas/User",
    });
    expect(schemas.OrderPagedResponse.properties.data.items).toEqual({
      $ref: "#/components/schemas/Order",
    });
    expect(schemas.OrderPagedResponse.properties.currency).toEqual({
      type: "string",
    });
    expect(schemas.PagedResponse.properties.data.items).toEqual({
      type: "object",
    });

    const generatedCode = await fs.readFile(latest.importKey, "utf-8");
    expect(generatedCode).not.toContain("$dynamicRef");
    expect(generatedCode).toContain("#/components/schemas/User");
    expect(generatedCode).toContain("#/components/schemas/Order");
  });
});
