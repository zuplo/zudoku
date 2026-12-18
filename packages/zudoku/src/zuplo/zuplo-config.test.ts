import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readZuploDevPortalConfig } from "./zuplo-config.js";

describe("readZuploDevPortalConfig", () => {
  let projectDir: string;
  let rootDir: string;

  beforeEach(async () => {
    projectDir = await fs.mkdtemp(path.join(os.tmpdir(), "zuplo-config-"));
    rootDir = path.join(projectDir, "docs");
    await fs.mkdir(rootDir);
  });

  afterEach(async () => {
    await fs.rm(projectDir, { recursive: true, force: true });
  });

  const writeConfig = (text: string) =>
    fs.writeFile(path.join(projectDir, "zuplo.jsonc"), text);

  it("defaults to the gateway when the project has no zuplo.jsonc", async () => {
    await expect(readZuploDevPortalConfig(rootDir)).resolves.toEqual({
      openApiServers: "gateway",
    });
  });

  it("defaults to the gateway when devPortal.openApiServers is unset", async () => {
    await writeConfig(`{
      // comment
      "version": 1,
      "devPortal": { "serverSideRendering": true },
    }`);
    await expect(readZuploDevPortalConfig(rootDir)).resolves.toEqual({
      openApiServers: "gateway",
    });
  });

  it("reads devPortal.openApiServers", async () => {
    await writeConfig(`{
      "version": 1,
      // Keep the servers from the OpenAPI documents.
      "devPortal": { "openApiServers": "document" },
    }`);
    await expect(readZuploDevPortalConfig(rootDir)).resolves.toEqual({
      openApiServers: "document",
    });
  });

  it("fails on an unknown value", async () => {
    await writeConfig(`{ "devPortal": { "openApiServers": true } }`);
    await expect(readZuploDevPortalConfig(rootDir)).rejects.toThrow(
      'Invalid devPortal.openApiServers in zuplo.jsonc: true. Valid values are "gateway", "document".',
    );
  });

  it("fails when zuplo.jsonc is not valid JSONC", async () => {
    await writeConfig(`{ "devPortal": { "openApiServers": "document" `);
    await expect(readZuploDevPortalConfig(rootDir)).rejects.toThrow(
      "zuplo.jsonc is not valid JSONC",
    );
  });
});
