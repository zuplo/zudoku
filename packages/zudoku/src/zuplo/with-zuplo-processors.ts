import fs from "node:fs/promises";
import path from "node:path";
import { ZuploEnv } from "../app/env.js";
import type {
  Processor,
  ProcessorArg,
} from "../config/validators/BuildSchema.js";
import { removeExtensions } from "../lib/plugins/openapi/processors/removeExtensions.js";
import { enrichWithZuploMcpServerData } from "./enrich-with-zuplo-mcp.js";
import { enrichWithZuploData } from "./enrich-with-zuplo.js";
import { readZuploDevPortalConfig } from "./zuplo-config.js";

export const getProcessors = async (rootDir: string): Promise<Processor[]> => {
  const policiesConfig = JSON.parse(
    await fs.readFile(path.join(rootDir, "../config/policies.json"), "utf-8"),
  );
  const { openApiServers } = await readZuploDevPortalConfig(rootDir);
  // `ZUPLO_PUBLIC_DISABLE_INJECT_ENDPOINT` predates the zuplo.jsonc setting
  // and keeps working for projects that set it. It isn't documented: projects
  // set `devPortal.openApiServers` instead.
  const keepDocumentServers =
    openApiServers === "document" ||
    Boolean(process.env.ZUPLO_PUBLIC_DISABLE_INJECT_ENDPOINT);

  return [
    enrichWithZuploData({ policiesConfig }),
    enrichWithZuploMcpServerData({ rootDir }),
    ({ schema }: ProcessorArg) => {
      const url = ZuploEnv.serverUrl;
      if (!url || keepDocumentServers) return schema;
      return { ...schema, servers: [{ url }] };
    },
    removeExtensions({ shouldRemove: (key) => key.startsWith("x-zuplo") }),
  ];
};

export default getProcessors;
