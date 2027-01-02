import {
  createComparator,
  createMerger,
  createShallowAllOfMerge,
} from "@x0k/json-schema-merge";
import {
  createDeduplicator,
  createIntersector,
} from "@x0k/json-schema-merge/lib/array";
import type { JSONSchema7Definition } from "json-schema";

const { compareSchemaDefinitions, compareSchemaValues } = createComparator();
const { mergeArrayOfSchemaDefinitions } = createMerger({
  intersectJson: createIntersector(compareSchemaValues),
  deduplicateJsonSchemaDef: createDeduplicator(compareSchemaDefinitions),
  // Default mergers throw on incompatible type/enum pairs, which aborts the
  // whole flatten even when the bad pair is one branch of a pairwise `anyOf`
  // combination. Union instead.
  mergers: {
    type: (a, b) => {
      if (a === b) return a;
      const aArr = Array.isArray(a) ? a : [a];
      const bArr = Array.isArray(b) ? b : [b];
      const set = new Set([...aArr, ...bArr]);
      return set.size === 1 ? [...set][0]! : ([...set] as typeof a);
    },
    enum: (a, b) => Array.from(new Set([...a, ...b])),
  },
});

// With `additionalProperties: false`, the merger drops every property that the
// other `allOf` branches declare, because no value could satisfy all branches.
// Generators put it on base and derived schemas alike, so the docs would lose
// inherited properties. Merge without it, then close the merged schema again.
const mergeClosedSchemas = (
  schemas: JSONSchema7Definition[],
): JSONSchema7Definition => {
  let isClosed = false;
  const openSchemas = schemas.map((schema) => {
    if (typeof schema !== "object" || schema.additionalProperties !== false) {
      return schema;
    }
    isClosed = true;
    const { additionalProperties: _, ...rest } = schema;
    return rest;
  });

  const merged = mergeArrayOfSchemaDefinitions(openSchemas);
  if (!isClosed || merged === false) return merged;

  return {
    ...(typeof merged === "object" ? merged : {}),
    additionalProperties: false,
  };
};

const shallowAllOfMerge = createShallowAllOfMerge(mergeClosedSchemas);

// Recursively flattens all `allOf` keywords in a JSON Schema object.
export const flattenAllOf = (
  schema: JSONSchema7Definition,
): JSONSchema7Definition => {
  const merged = shallowAllOfMerge(schema);

  // Convert boolean schemas to object form for OpenAPI compatibility
  // true (accepts anything) → {} (empty schema)
  // false (rejects everything) → { not: {} } (schema that never validates)
  if (typeof merged === "boolean") {
    return merged ? {} : { not: {} };
  }

  if (merged == null || typeof merged !== "object") {
    return merged;
  }

  const { properties, items, additionalProperties } = merged;

  if (properties != null && typeof properties === "object") {
    for (const [name, sub] of Object.entries(properties)) {
      if (sub && typeof sub === "object") {
        properties[name] = flattenAllOf(sub);
      }
    }
  }

  if (items != null && typeof items === "object") {
    if (Array.isArray(items)) {
      merged.items = items.map((it: JSONSchema7Definition) =>
        it && typeof it === "object" ? flattenAllOf(it) : it,
      );
    } else {
      merged.items = flattenAllOf(items);
    }
  }

  if (additionalProperties && typeof additionalProperties === "object") {
    merged.additionalProperties = flattenAllOf(additionalProperties);
  }

  for (const key of ["anyOf", "oneOf"] as const) {
    const arr = merged[key];
    if (!Array.isArray(arr)) continue;
    merged[key] = arr.map((v) =>
      typeof v === "object" && v != null ? flattenAllOf(v) : v,
    );
  }

  return merged;
};
