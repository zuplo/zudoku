import fs from "node:fs/promises";
import path from "node:path";
import { type ParseError, parse, printParseErrorCode } from "jsonc-parser";
import { ZudokuError } from "../lib/util/invariant.js";

/**
 * Where the dev portal takes the `servers` of a Zuplo project's OpenAPI
 * documents from, set by `devPortal.openApiServers` in `zuplo.jsonc`:
 *
 * - `gateway` (default): replace them with the URL of the gateway deployed
 *   with the portal.
 * - `document`: keep the `servers` the OpenAPI document lists.
 */
export const OPEN_API_SERVERS = ["gateway", "document"] as const;
export type OpenApiServers = (typeof OPEN_API_SERVERS)[number];

export type ZuploDevPortalConfig = {
  openApiServers: OpenApiServers;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isOpenApiServers = (value: unknown): value is OpenApiServers =>
  OPEN_API_SERVERS.some((option) => option === value);

/**
 * Reads the dev portal settings from the Zuplo project's `zuplo.jsonc`, which
 * sits one level above the portal's root directory. A project without a
 * `zuplo.jsonc` gets the defaults; a file that isn't valid JSONC, or a setting
 * with an unknown value, fails the build.
 */
export const readZuploDevPortalConfig = async (
  rootDir: string,
): Promise<ZuploDevPortalConfig> => {
  const configPath = path.join(rootDir, "../zuplo.jsonc");

  let text: string;
  try {
    text = await fs.readFile(configPath, "utf-8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return { openApiServers: "gateway" };
    }
    throw error;
  }

  const errors: ParseError[] = [];
  const config: unknown = parse(text, errors, { allowTrailingComma: true });
  const [firstError] = errors;
  if (firstError) {
    throw new ZudokuError(
      `zuplo.jsonc is not valid JSONC: ${printParseErrorCode(firstError.error)} at offset ${firstError.offset}.`,
      { title: "Invalid zuplo.jsonc" },
    );
  }

  const devPortal = isRecord(config) ? config.devPortal : undefined;
  const openApiServers = isRecord(devPortal)
    ? devPortal.openApiServers
    : undefined;

  if (openApiServers === undefined) {
    return { openApiServers: "gateway" };
  }

  if (!isOpenApiServers(openApiServers)) {
    throw new ZudokuError(
      `Invalid devPortal.openApiServers in zuplo.jsonc: ${JSON.stringify(openApiServers)}. Valid values are ${OPEN_API_SERVERS.map((option) => `"${option}"`).join(", ")}.`,
      { title: "Invalid zuplo.jsonc" },
    );
  }

  return { openApiServers };
};
