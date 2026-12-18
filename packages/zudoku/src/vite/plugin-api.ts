import fs from "node:fs/promises";
import path from "node:path";
import { deepEqual } from "fast-equals";
import { type Plugin, runnerImport } from "vite";
import { parse as parseYaml } from "yaml";
import { ZuploEnv } from "../app/env.js";
import { getZudokuRootDir } from "../cli/common/package-json.js";
import { type ConfigWithMeta, getCurrentConfig } from "../config/loader.js";
import {
  getBuildConfig,
  type Processor,
} from "../config/validators/BuildSchema.js";
import { getAllTags } from "../lib/oas/graphql/index.js";
import type { OpenAPIDocument } from "../lib/oas/parser/index.js";
import type {
  ApiCatalogItem,
  ApiCatalogPluginOptions,
} from "../lib/plugins/api-catalog/index.js";
import {
  MCP_CATALOG,
  type OasDocumentType,
  type VersionedInput,
} from "../lib/plugins/openapi/interfaces.js";
import { removeInternal } from "../lib/plugins/openapi/processors/removeInternal.js";
import {
  countMcpServers,
  countOperations,
  isKnownDocumentType,
  readDocumentType,
} from "../lib/plugins/openapi/util/documentType.js";
import { ensureArray } from "../lib/util/ensureArray.js";
import {
  createOpenApiDevMiddleware,
  writeOpenApiPublications,
} from "./api/openapi-publication.js";
import { SchemaManager } from "./api/SchemaManager.js";
import { reload } from "./plugin-config-reload.js";
import { invalidate as invalidateNavigation } from "./plugin-navigation.js";

const PROCESSED_STORE_SUBPATH = "node_modules/.zudoku/processed";

// Processors read `defaults.apis` (layered under each API's `options`), so a
// change there has to reprocess too.
export const schemaConfigurationChanged = (
  current: Pick<ConfigWithMeta, "apis" | "basePath" | "defaults">,
  next: Pick<ConfigWithMeta, "apis" | "basePath" | "defaults">,
) =>
  current.basePath !== next.basePath ||
  !deepEqual(current.apis, next.apis) ||
  !deepEqual(current.defaults?.apis, next.defaults?.apis);

// Emitted once per virtual module. Every API spreads it, so authored
// `options` still override these and per-API keys stay next to the spread.
export const generateDefaultApiOptionsCode = () => [
  `const defaultApiOptions = {`,
  `  examplesLanguage: config.defaults?.apis?.examplesLanguage ?? config.defaults?.examplesLanguage,`,
  `  supportedLanguages: config.defaults?.apis?.supportedLanguages,`,
  `  disablePlayground: config.defaults?.apis?.disablePlayground,`,
  `  disableSidecar: config.defaults?.apis?.disableSidecar,`,
  `  disableRequestBox: config.defaults?.apis?.disableRequestBox,`,
  `  disableSecurity: config.defaults?.apis?.disableSecurity ?? true,`,
  `  disableMcpAuthInstructions: config.defaults?.apis?.disableMcpAuthInstructions,`,
  `  showVersionSelect: config.defaults?.apis?.showVersionSelect ?? "if-available",`,
  `  showInfoPage: config.defaults?.apis?.showInfoPage,`,
  `  schemaDownload: config.defaults?.apis?.schemaDownload,`,
  `};`,
];

const UNSAFE_CODE_CHARS: Record<string, string> = {
  "<": "\\u003C",
  ">": "\\u003E",
  "\u2028": "\\u2028",
  "\u2029": "\\u2029",
};

// JSON.stringify yields a valid JS string literal; additionally escape the
// characters that are unsafe once generated code is inlined into HTML.
const toCodeString = (value: string) =>
  JSON.stringify(value).replace(
    /[<>\u2028\u2029]/g,
    (char) => UNSAFE_CODE_CHARS[char] ?? char,
  );

export const generateSchemaImportsCode = (
  schemaImports: { importKey: string; processedTime: number }[],
  name = "schemaImports",
) => [
  `const ${name} = {`,
  ...schemaImports.map(
    (schema) =>
      `  ${toCodeString(schema.importKey)}: () => import(${toCodeString(`${schema.importKey.replaceAll("\\", "/")}?d=${schema.processedTime}`)}),`,
  ),
  "};",
];

const warn = (message: string) => {
  // biome-ignore lint/suspicious/noConsole: Logging allowed here
  console.warn(`[zudoku] ${message}`);
};

/**
 * Reads `x-zudoku-type` off a processed schema. Unknown values warn and fall
 * back to the default view rather than failing the build, so a schema authored
 * against a newer Zudoku still builds against an older one.
 */
const resolveDocumentType = (
  schema: OpenAPIDocument,
  apiPath = "<unknown>",
): OasDocumentType | undefined => {
  const value = readDocumentType(schema);
  if (value === undefined) return undefined;
  if (isKnownDocumentType(value)) return value;

  warn(
    `Unknown "x-zudoku-type" value ${JSON.stringify(value)} in "${apiPath}". Rendering the default API view.`,
  );
  return undefined;
};

/** `type: "raw"` inputs are schema strings in the config, so they resolve at
 * build time like files do. `parse` handles JSON as well, YAML being a
 * superset of it. */
const resolveRawDocumentType = (input: string, apiPath = "<unknown>") => {
  try {
    return resolveDocumentType(parseYaml(input), apiPath);
  } catch {
    // An unparseable raw schema fails later with a better message than
    // anything this could produce.
    return undefined;
  }
};

const viteApiPlugin = async (): Promise<Plugin> => {
  const virtualModuleId = "virtual:zudoku-api-plugins";
  const resolvedVirtualModuleId = `\0${virtualModuleId}`;

  const initialConfig = getCurrentConfig();

  // Load Zuplo-specific processors if in Zuplo environment
  const zuploProcessors = ZuploEnv.isZuplo
    ? await runnerImport<{ default: (rootDir: string) => Processor[] }>(
        path.resolve(getZudokuRootDir(), "src/zuplo/with-zuplo-processors.ts"),
      ).then((m) => m.module.default(initialConfig.__meta.rootDir))
    : [];

  const buildConfig = await getBuildConfig();
  const buildProcessors = buildConfig?.processors ?? [];

  const tmpStoreDir = path.posix.join(
    initialConfig.__meta.rootDir,
    PROCESSED_STORE_SUBPATH,
  );

  const processors = [...buildProcessors, removeInternal(), ...zuploProcessors];
  const schemaManager = new SchemaManager({
    storeDir: tmpStoreDir,
    config: initialConfig,
    processors,
  });

  await fs.rm(tmpStoreDir, { recursive: true, force: true });
  await fs.mkdir(tmpStoreDir, { recursive: true });
  await schemaManager.processAllSchemas();

  return {
    name: "zudoku-api-plugins",
    async buildStart() {
      schemaManager
        .getAllTrackedFiles()
        .forEach((file) => this.addWatchFile(file));
    },
    configureServer(server) {
      // Serve downloadable and explicitly published OpenAPI schema files.
      server.middlewares.use(
        createOpenApiDevMiddleware({
          getPublications: () => schemaManager.getPublishedSchemas(),
          getDownloadPathMap: () => schemaManager.getUrlToFilePathMap(),
        }),
      );

      server.watcher.on("change", async (id) => {
        const mainFiles = schemaManager.getFilesToReprocess(id);
        if (mainFiles.length === 0) return;

        // biome-ignore lint/suspicious/noConsole: Logging allowed here
        console.log(`Re-processing schema ${id}`);

        try {
          for (const inputConfig of mainFiles) {
            await schemaManager.processSchema(inputConfig);
          }
        } catch (error) {
          const err = error instanceof Error ? error : new Error(String(error));
          server.config.logger.error(
            `Failed to re-process schema ${id}. Fix the error and save again.`,
            { error: err },
          );
          server.ws.send({
            type: "error",
            err: {
              message: `Failed to re-process schema ${id}: ${err.message}`,
              stack: err.stack ?? "",
            },
          });
          return;
        }
        schemaManager
          .getAllTrackedFiles()
          .forEach((file) => server.watcher.add(file));

        invalidateNavigation(server);
        reload(server);
      });
    },
    resolveId(id) {
      if (id === virtualModuleId) {
        return resolvedVirtualModuleId;
      }
    },
    async load(id) {
      if (id !== resolvedVirtualModuleId) return;

      const config = getCurrentConfig();

      if (schemaConfigurationChanged(schemaManager.config, config)) {
        schemaManager.config = config;
        await schemaManager.processAllSchemas();
        schemaManager
          .getAllTrackedFiles()
          .forEach((file) => this.addWatchFile(file));
      }

      if (config.__meta.mode === "standalone") {
        return [
          "export const configuredApiPlugins = [];",
          "export const configuredApiCatalogPlugins = [];",
        ].join("\n");
      }

      const code = [
        `import config from "virtual:zudoku-config";`,
        `const configuredApiPlugins = [];`,
        `const configuredApiCatalogPlugins = [];`,
      ];

      if (config.apis) {
        code.push('import { openApiPlugin } from "zudoku/plugins/openapi";');
        code.push(
          `const apis = Array.isArray(config.apis) ? config.apis : [config.apis]`,
        );
        code.push(...generateDefaultApiOptionsCode());
        const apis = ensureArray(config.apis);
        const apiMetadata: ApiCatalogItem[] = [];

        for (const apiConfig of apis) {
          if (apiConfig.type === "file" && apiConfig.path) {
            const latestSchema = schemaManager.getLatestSchema(apiConfig.path);
            if (!latestSchema?.schema.info) continue;

            // A catalog document hides its non-MCP operations, so counting all
            // of them would advertise endpoints the page never renders.
            const isCatalog =
              resolveDocumentType(latestSchema.schema, apiConfig.path) ===
              MCP_CATALOG;

            const operationCount = isCatalog
              ? countMcpServers(latestSchema.schema)
              : countOperations(latestSchema.schema);

            const rawVersion = latestSchema.schema.info.version;
            const version = rawVersion
              ? rawVersion.startsWith("v") || rawVersion.startsWith("V")
                ? rawVersion
                : `v${rawVersion}`
              : undefined;

            apiMetadata.push({
              path: apiConfig.path,
              label: latestSchema.schema.info.title,
              description: latestSchema.schema.info.description ?? "",
              categories: apiConfig.categories ?? [],
              version,
              operationCount,
              countLabel: isCatalog
                ? operationCount === 1
                  ? "server"
                  : "servers"
                : undefined,
            });
          }
        }

        // Generate API plugin code
        let apiIndex = -1;
        for (const apiConfig of apis) {
          apiIndex++;
          if (apiConfig.type === "file") {
            if (!apiConfig.path) continue;

            const schemas = schemaManager.getSchemasForPath(apiConfig.path);

            if (!schemas?.length) continue;

            const allSlugs = new Set<string>();
            const versionedInput = schemas.map<VersionedInput>((s) => {
              const versionTags = getAllTags(s.schema);
              versionTags.forEach(({ slug }) => {
                if (slug) allSlugs.add(slug);
              });

              return {
                path: s.path,
                version: s.version,
                downloadUrl: s.downloadUrl,
                label: s.label ?? s.schema.info?.version,
                input: s.importKey,
                hasUntaggedOperations: versionTags.some(
                  (tag) => tag.name === undefined,
                ),
                tagPages: versionTags.flatMap((t) => t.slug ?? []),
              };
            });

            const tags = Array.from(allSlugs);

            // Catalog mode renders a single page, so it reads the flag from the
            // latest schema only and ignores the other versions entirely.
            const latest = schemas.at(0);
            const documentType = latest
              ? resolveDocumentType(latest.schema, apiConfig.path)
              : undefined;

            if (documentType === MCP_CATALOG) {
              if (schemas.length > 1) {
                warn(
                  `"${apiConfig.path}" is an MCP catalog with ${schemas.length} versions. Only the latest is rendered; catalog documents do not support version switching.`,
                );
              }
              if (latest && countMcpServers(latest.schema) === 0) {
                warn(
                  `"${apiConfig.path}" is marked as an MCP catalog but has no operations with "x-mcp-server". The catalog will render empty.`,
                );
              }
            }

            // Each API gets a registry of only its own schemas. The protected
            // annotator follows the registry into the plugin's `path`, so a
            // shared registry would put every schema under every API's route.
            // GraphQLClient merges the registries for the local server.
            const schemaImportsName = `schemaImports${apiIndex}`;
            code.push(
              ...generateSchemaImportsCode(
                schemas.filter((s) => s.importKey),
                schemaImportsName,
              ),
              "configuredApiPlugins.push(openApiPlugin({",
              `  type: "file",`,
              `  input: ${JSON.stringify(versionedInput)},`,
              `  path: ${JSON.stringify(apiConfig.path)},`,
              `  tagPages: ${JSON.stringify(tags)},`,
              ...(documentType
                ? [`  documentType: ${JSON.stringify(documentType)},`]
                : []),
              `  options: {`,
              `    ...defaultApiOptions,`,
              `    expandAllTags: config.defaults?.apis?.expandAllTags ?? true,`,
              `    transformExamples: config.defaults?.apis?.transformExamples,`,
              `    generateCodeSnippet: config.defaults?.apis?.generateCodeSnippet,`,
              `    ...(apis[${apiIndex}].options ?? {}),`,
              `  },`,
              `  schemaImports: ${schemaImportsName},`,
              "}));",
            );
          } else {
            // URL schemas are fetched in the browser, so the flag can only be
            // resolved for inputs available at build time. A flagged URL schema
            // silently keeps the default view.
            const documentType =
              apiConfig.type === "raw"
                ? resolveRawDocumentType(apiConfig.input, apiConfig.path)
                : undefined;

            code.push(
              "configuredApiPlugins.push(openApiPlugin({",
              `  ...${JSON.stringify(apiConfig)},`,
              ...(documentType
                ? [`  documentType: ${JSON.stringify(documentType)},`]
                : []),
              "  options: {",
              `    ...defaultApiOptions,`,
              `    expandAllTags: config.defaults?.apis?.expandAllTags ?? false,`,
              `    ...${JSON.stringify(apiConfig.options ?? {})},`,
              "  },",
              "}));",
            );
          }
        }

        if (config.catalogs) {
          code.push(
            'import { apiCatalogPlugin } from "zudoku/plugins/api-catalog";',
          );

          const catalogs = ensureArray(config.catalogs);

          const categories = apis
            .flatMap((api) => api.categories ?? [])
            .reduce((acc, catalog) => {
              if (!acc.has(catalog.label)) {
                acc.set(catalog.label ?? "", new Set(catalog.tags));
              }
              for (const tag of catalog.tags) {
                acc.get(catalog.label ?? "")?.add(tag);
              }
              return acc;
            }, new Map<string, Set<string>>());

          const categoryList = Array.from(categories.entries()).map(
            ([label, tags]) => ({
              label,
              tags: Array.from(tags),
            }),
          );

          for (let i = 0; i < catalogs.length; i++) {
            const catalog = catalogs[i];
            if (!catalog) {
              continue;
            }
            const apiCatalogConfig: ApiCatalogPluginOptions = {
              ...catalog,
              items: apiMetadata,
              label: catalog.label,
              categories: categoryList,
              filterCatalogItems: catalog.filterItems,
            };

            code.push(
              `configuredApiCatalogPlugins.push(apiCatalogPlugin({`,
              `  ...${JSON.stringify(apiCatalogConfig, null, 2)},`,
              `  filterCatalogItems: Array.isArray(config.catalogs)`,
              `    ? config.catalogs[${i}].filterItems`,
              `    : config.catalogs.filterItems,`,
              `}));`,
            );
          }
        }
      }

      code.push(
        `export { configuredApiPlugins, configuredApiCatalogPlugins };`,
      );

      return code.join("\n");
    },
    async closeBundle() {
      if (this.environment.name === "ssr") return;

      const config = getCurrentConfig();
      const pathMap = schemaManager.getUrlToFilePathMap();

      if (process.env.NODE_ENV !== "production") return;

      for (const [urlPath, inputPath] of pathMap) {
        const content = await fs.readFile(inputPath, "utf-8");
        const outputPath = path.join(config.__meta.rootDir, "dist", urlPath);

        await fs.mkdir(path.dirname(outputPath), { recursive: true });
        await fs.writeFile(outputPath, content, "utf-8");
      }

      await writeOpenApiPublications(
        path.join(config.__meta.rootDir, "dist"),
        schemaManager.getPublishedSchemas(),
      );
    },
  };
};

export default viteApiPlugin;
