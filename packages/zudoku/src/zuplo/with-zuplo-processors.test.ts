import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenAPIDocument } from "../lib/oas/graphql/index.js";
import { getProcessors } from "./with-zuplo-processors.js";

const schema = {
  openapi: "3.1.0",
  info: { title: "Test", version: "1.0.0" },
  servers: [{ url: "https://api.example.com" }],
  paths: {},
} satisfies OpenAPIDocument;

describe("Zuplo server processor", () => {
  let tempDir: string;
  let rootDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "zudoku-zuplo-"));
    rootDir = path.join(tempDir, "docs");
    await fs.mkdir(rootDir);
    await fs.mkdir(path.join(tempDir, "config"));
    await fs.writeFile(
      path.join(tempDir, "config/policies.json"),
      JSON.stringify({ policies: [] }),
    );
    vi.stubEnv("ZUPLO_SERVER_URL", "https://gateway.zuplo.dev");
    vi.stubEnv("ZUPLO_PUBLIC_DISABLE_INJECT_ENDPOINT", "");
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  const run = async (options?: { servers?: "gateway" | "document" }) => {
    const processors = await getProcessors(rootDir);
    return processors.reduce<Promise<OpenAPIDocument>>(
      async (doc, processor) =>
        processor({
          schema: await doc,
          file: path.join(rootDir, "openapi.json"),
          params: {},
          options,
          dereference: async (s) => s,
        }),
      Promise.resolve(structuredClone(schema)),
    );
  };

  it("replaces the servers with the gateway URL by default", async () => {
    const result = await run();
    expect(result.servers).toEqual([{ url: "https://gateway.zuplo.dev" }]);
  });

  it("replaces the servers with the gateway URL for servers: gateway", async () => {
    const result = await run({ servers: "gateway" });
    expect(result.servers).toEqual([{ url: "https://gateway.zuplo.dev" }]);
  });

  it("keeps the document's servers for servers: document", async () => {
    const result = await run({ servers: "document" });
    expect(result.servers).toEqual([{ url: "https://api.example.com" }]);
  });
});
