import { CIRCULAR_REF } from "../../graphql/constants.js";

type SchemaObject = Record<string, unknown>;

type AnchorFrame = {
  dynamicAnchors: Map<string, SchemaObject>;
  staticAnchors: Map<string, SchemaObject>;
};

const isPlainObject = (value: unknown): value is SchemaObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const normalizeId = (id: string): string =>
  id.endsWith("#") ? id.slice(0, -1) : id;

const resolveUri = (ref: string, baseUri?: string): string => {
  const cleanRef = normalizeId(ref);
  if (!baseUri) return cleanRef;
  try {
    return normalizeId(new URL(cleanRef, baseUri).href);
  } catch {
    return cleanRef;
  }
};

const splitRef = (ref: string): { uriPart: string; fragment: string } => {
  const hashIndex = ref.indexOf("#");
  if (hashIndex === -1) {
    return { uriPart: ref, fragment: "" };
  }
  return {
    uriPart: ref.slice(0, hashIndex),
    fragment: ref.slice(hashIndex + 1),
  };
};

const decodePointerToken = (token: string): string => {
  let decoded = token;
  try {
    decoded = decodeURIComponent(token);
  } catch {
    // Keep raw token when percent-encoding is malformed
  }
  return decoded.replace(/~1/g, "/").replace(/~0/g, "~");
};

const resolveJsonPointer = (root: unknown, pointer: string): unknown => {
  if (pointer === "" || pointer === "/") return root;
  if (!pointer.startsWith("/")) return undefined;

  const segments = pointer.slice(1).split("/").map(decodePointerToken);
  let current: unknown = root;

  for (const segment of segments) {
    if (Array.isArray(current)) {
      const idx = Number(segment);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        return undefined;
      }
      current = current[idx];
    } else if (isPlainObject(current) && Object.hasOwn(current, segment)) {
      current = current[segment];
    } else {
      return undefined;
    }
  }

  return current;
};

const hasDynamicRef = (root: unknown): boolean => {
  const visited = new Set<object>();
  const stack: unknown[] = [root];

  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current !== "object" || current === null) continue;
    if (visited.has(current)) continue;
    visited.add(current);

    if (Array.isArray(current)) {
      for (const item of current) {
        stack.push(item);
      }
    } else {
      const obj = current as SchemaObject;
      if (typeof obj.$dynamicRef === "string") {
        return true;
      }
      for (const value of Object.values(obj)) {
        if (typeof value === "object" && value !== null) {
          stack.push(value);
        }
      }
    }
  }

  return false;
};

const isOpenApiDocument = (root: SchemaObject): boolean =>
  typeof root.openapi === "string" ||
  typeof root.swagger === "string" ||
  isPlainObject(root.paths) ||
  isPlainObject(root.components);

const collectSubtreeAnchors = (
  startNode: SchemaObject,
  dynamicAnchors: Map<string, SchemaObject>,
  staticAnchors: Map<string, SchemaObject>,
  stopAtRootId: boolean,
): void => {
  const visited = new Set<object>();
  const stack: Array<{ value: unknown; isStart: boolean }> = [
    { value: startNode, isStart: true },
  ];

  while (stack.length > 0) {
    const entry = stack.pop();
    if (!entry) continue;
    const { value, isStart } = entry;
    if (typeof value !== "object" || value === null) continue;
    if (visited.has(value)) continue;
    visited.add(value);

    if (Array.isArray(value)) {
      for (const item of value) {
        stack.push({ value: item, isStart: false });
      }
      continue;
    }

    const obj = value as SchemaObject;
    if ((!isStart || stopAtRootId) && typeof obj.$id === "string") {
      continue;
    }

    if (
      typeof obj.$dynamicAnchor === "string" &&
      !dynamicAnchors.has(obj.$dynamicAnchor)
    ) {
      dynamicAnchors.set(obj.$dynamicAnchor, obj);
    }

    if (typeof obj.$anchor === "string" && !staticAnchors.has(obj.$anchor)) {
      staticAnchors.set(obj.$anchor, obj);
    }

    for (const child of Object.values(obj)) {
      if (typeof child === "object" && child !== null) {
        stack.push({ value: child, isStart: false });
      }
    }
  }
};

/**
 * Resolves JSON Schema 2020-12 `$dynamicRef` and `$dynamicAnchor` references
 * across OpenAPI 3.1 documents and standalone JSON Schemas.
 *
 * - Fast-paths in O(n) with zero cloning when no `$dynamicRef` is present.
 * - Preserves standard local JSON Pointer `$ref`s whose targets do not depend
 *   on active dynamic anchors, so downstream codegen (`__refMap`) and
 *   dereferencing continue to work unchanged.
 */
export const resolveDynamicRefs = <T>(schema: T): T => {
  if (!isPlainObject(schema) || !hasDynamicRef(schema)) {
    return schema;
  }

  const source = structuredClone(schema) as SchemaObject;
  const docIsOpenApi = isOpenApiDocument(source);

  const idIndex = new Map<string, SchemaObject>();
  const nodeBaseUri = new Map<SchemaObject, string | undefined>();
  const nodeResource = new Map<SchemaObject, SchemaObject>();
  const anchorCache = new Map<SchemaObject, AnchorFrame | null>();
  const reverseDeps = new Map<object, Set<object>>();
  const refNodes: Array<{ node: SchemaObject; ref: string; baseUri?: string }> =
    [];
  const dynamicSeedNodes: SchemaObject[] = [];

  const addReverseDep = (child: object, parent: object): void => {
    let deps = reverseDeps.get(child);
    if (!deps) {
      deps = new Set<object>();
      reverseDeps.set(child, deps);
    }
    deps.add(parent);
  };

  const getAnchorsForNode = (node: SchemaObject): AnchorFrame | null => {
    if (anchorCache.has(node)) {
      return anchorCache.get(node) ?? null;
    }

    const dynamicAnchors = new Map<string, SchemaObject>();
    const staticAnchors = new Map<string, SchemaObject>();

    if (typeof node.$id === "string" || (node === source && !docIsOpenApi)) {
      collectSubtreeAnchors(node, dynamicAnchors, staticAnchors, false);
    } else {
      if (typeof node.$dynamicAnchor === "string") {
        dynamicAnchors.set(node.$dynamicAnchor, node);
      }
      if (typeof node.$anchor === "string") {
        staticAnchors.set(node.$anchor, node);
      }

      for (const defsKey of ["$defs", "definitions"] as const) {
        const defs = node[defsKey];
        if (isPlainObject(defs)) {
          for (const def of Object.values(defs)) {
            if (isPlainObject(def)) {
              collectSubtreeAnchors(def, dynamicAnchors, staticAnchors, true);
            }
          }
        }
      }
    }

    const frame =
      dynamicAnchors.size > 0 || staticAnchors.size > 0
        ? { dynamicAnchors, staticAnchors }
        : null;
    anchorCache.set(node, frame);
    return frame;
  };

  // Pass 1: Index $id resources, lexical base URIs/resources, and reverse dependency graph.
  const indexVisited = new Set<object>();
  const indexWalk = (
    current: unknown,
    parent: object | undefined,
    baseUri: string | undefined,
    resource: SchemaObject,
  ): void => {
    if (typeof current !== "object" || current === null) return;
    if (parent) {
      addReverseDep(current, parent);
    }
    if (indexVisited.has(current)) return;
    indexVisited.add(current);

    if (Array.isArray(current)) {
      for (const item of current) {
        indexWalk(item, current, baseUri, resource);
      }
      return;
    }

    const obj = current as SchemaObject;
    let nextBaseUri = baseUri;
    let nextResource = resource;

    if (typeof obj.$id === "string") {
      const cleanId = normalizeId(obj.$id);
      const resolvedId = resolveUri(obj.$id, baseUri);
      nextBaseUri = resolvedId;
      nextResource = obj;
      idIndex.set(resolvedId, obj);
      if (!idIndex.has(cleanId)) {
        idIndex.set(cleanId, obj);
      }
    } else if (getAnchorsForNode(obj) !== null) {
      nextResource = obj;
    }

    nodeBaseUri.set(obj, nextBaseUri);
    nodeResource.set(obj, nextResource);

    if (typeof obj.$dynamicRef === "string") {
      dynamicSeedNodes.push(obj);
    }
    if (typeof obj.$ref === "string") {
      refNodes.push({ node: obj, ref: obj.$ref, baseUri: nextBaseUri });
    }

    for (const value of Object.values(obj)) {
      if (typeof value === "object" && value !== null) {
        indexWalk(value, obj, nextBaseUri, nextResource);
      }
    }
  };

  indexWalk(source, undefined, undefined, source);

  const lookupResource = (
    uriPart: string,
    baseUri?: string,
  ): SchemaObject | undefined => {
    if (uriPart === "") return undefined;
    const resolved = resolveUri(uriPart, baseUri);
    return idIndex.get(resolved) ?? idIndex.get(normalizeId(uriPart));
  };

  const resolveStaticRefTarget = (
    ref: string,
    baseUri: string | undefined,
    lexicalResource: SchemaObject,
  ): unknown => {
    const { uriPart, fragment } = splitRef(ref);
    const targetRoot =
      uriPart === ""
        ? fragment.startsWith("/") || fragment === ""
          ? source
          : lexicalResource
        : lookupResource(uriPart, baseUri);

    if (!targetRoot) return undefined;
    if (fragment === "") return targetRoot;
    if (fragment.startsWith("/")) {
      return resolveJsonPointer(targetRoot, fragment);
    }

    const anchors = getAnchorsForNode(targetRoot);
    return (
      anchors?.staticAnchors.get(fragment) ??
      anchors?.dynamicAnchors.get(fragment)
    );
  };

  // Connect $ref edges into reverseDeps so transitive reachability to $dynamicRef is exact.
  for (const { node, ref, baseUri } of refNodes) {
    const target = resolveStaticRefTarget(
      ref,
      baseUri,
      nodeResource.get(node) ?? source,
    );
    if (typeof target === "object" && target !== null) {
      addReverseDep(target, node);
    }
  }

  // Pass 2: Reverse-BFS to find every object that directly or transitively reaches a $dynamicRef.
  const hasDynamicRefSet = new Set<object>(dynamicSeedNodes);
  const worklist: object[] = [...dynamicSeedNodes];

  while (worklist.length > 0) {
    const current = worklist.pop();
    if (!current) continue;
    const parents = reverseDeps.get(current);
    if (!parents) continue;
    for (const parent of parents) {
      if (!hasDynamicRefSet.has(parent)) {
        hasDynamicRefSet.add(parent);
        worklist.push(parent);
      }
    }
  }

  const resolveDynamicRefTarget = (
    ref: string,
    baseUri: string | undefined,
    lexicalResource: SchemaObject,
    dynamicScope: AnchorFrame[],
  ): unknown => {
    const { uriPart, fragment } = splitRef(ref);

    if (fragment === "" || fragment.startsWith("/")) {
      const targetRoot =
        uriPart === "" ? source : lookupResource(uriPart, baseUri);
      if (!targetRoot) return undefined;
      return fragment === ""
        ? targetRoot
        : resolveJsonPointer(targetRoot, fragment);
    }

    const initialResource =
      uriPart === "" ? lexicalResource : lookupResource(uriPart, baseUri);
    const initialAnchors = initialResource
      ? getAnchorsForNode(initialResource)
      : null;

    // JSON Schema 2020-12 section 8.2.3.2:
    // Dynamic lookup applies only when the initial target resource defines a
    // matching $dynamicAnchor. If only a static $anchor exists, resolve statically.
    if (initialAnchors?.dynamicAnchors.has(fragment)) {
      for (const frame of dynamicScope) {
        const match = frame.dynamicAnchors.get(fragment);
        if (match) return match;
      }
      return initialAnchors.dynamicAnchors.get(fragment);
    }

    if (initialAnchors?.staticAnchors.has(fragment)) {
      return initialAnchors.staticAnchors.get(fragment);
    }

    // Fallback for schemas that omit a default $dynamicAnchor in the template
    // and only declare $dynamicAnchor in an enclosing caller.
    for (const frame of dynamicScope) {
      const match = frame.dynamicAnchors.get(fragment);
      if (match) return match;
    }

    return undefined;
  };

  // Pass 3: Resolve $dynamicRef (and dynamic-scope-dependent $ref) without mutating `source`.
  const activeNodes = new Set<SchemaObject>();

  const resolveValue = (
    value: unknown,
    dynamicScope: AnchorFrame[],
    baseUri: string | undefined,
    lexicalResource: SchemaObject,
  ): unknown => {
    if (Array.isArray(value)) {
      return value.map((item) =>
        resolveValue(item, dynamicScope, baseUri, lexicalResource),
      );
    }

    if (!isPlainObject(value)) {
      return value;
    }

    return resolveObject(value, dynamicScope, baseUri, lexicalResource, false);
  };

  const resolveObject = (
    node: SchemaObject,
    dynamicScope: AnchorFrame[],
    inheritedBaseUri: string | undefined,
    inheritedResource: SchemaObject,
    stripAnchors: boolean,
  ): unknown => {
    if (activeNodes.has(node)) {
      return CIRCULAR_REF;
    }

    const currentBaseUri = nodeBaseUri.has(node)
      ? nodeBaseUri.get(node)
      : inheritedBaseUri;
    const currentResource = nodeResource.get(node) ?? inheritedResource;
    const localAnchors = getAnchorsForNode(node);

    const nextScope = localAnchors
      ? [...dynamicScope, localAnchors]
      : dynamicScope;

    activeNodes.add(node);

    try {
      // Handle $dynamicRef
      if (typeof node.$dynamicRef === "string") {
        const { $dynamicRef, ...siblings } = node;
        const target = resolveDynamicRefTarget(
          $dynamicRef,
          currentBaseUri,
          currentResource,
          nextScope,
        );

        if (target === undefined) {
          return resolveEntries(
            node,
            nextScope,
            currentBaseUri,
            currentResource,
            stripAnchors,
          );
        }

        const resolvedSiblings = resolveSiblings(
          siblings,
          nextScope,
          currentBaseUri,
          currentResource,
          stripAnchors,
        );
        const hasSiblings = Object.keys(resolvedSiblings).length > 0;

        let resolvedTarget: unknown;
        if (isPlainObject(target)) {
          resolvedTarget = resolveObject(
            target,
            nextScope,
            nodeBaseUri.get(target) ?? currentBaseUri,
            nodeResource.get(target) ?? currentResource,
            true,
          );
        } else {
          resolvedTarget = resolveValue(
            target,
            nextScope,
            currentBaseUri,
            currentResource,
          );
        }

        return mergeResolvedWithSiblings(
          resolvedTarget,
          resolvedSiblings,
          hasSiblings,
        );
      }

      // Handle $ref when target depends on active dynamic scope or uses non-pointer URI ($id / #anchor)
      if (typeof node.$ref === "string") {
        const ref = node.$ref;
        const isLocalPointer = ref.startsWith("#/");
        const hasActiveDynamicAnchors = nextScope.some(
          (frame) => frame.dynamicAnchors.size > 0,
        );
        const target = resolveStaticRefTarget(
          ref,
          currentBaseUri,
          currentResource,
        );

        const shouldExpand =
          target !== undefined &&
          (!isLocalPointer ||
            (hasActiveDynamicAnchors &&
              typeof target === "object" &&
              target !== null &&
              hasDynamicRefSet.has(target)));

        if (shouldExpand) {
          const { $ref: _ignored, ...siblings } = node;
          const resolvedSiblings = resolveSiblings(
            siblings,
            nextScope,
            currentBaseUri,
            currentResource,
            stripAnchors,
          );
          const hasSiblings = Object.keys(resolvedSiblings).length > 0;

          let resolvedTarget: unknown;
          if (isPlainObject(target)) {
            resolvedTarget = resolveObject(
              target,
              nextScope,
              nodeBaseUri.get(target) ?? currentBaseUri,
              nodeResource.get(target) ?? currentResource,
              false,
            );
          } else {
            resolvedTarget = resolveValue(
              target,
              nextScope,
              currentBaseUri,
              currentResource,
            );
          }

          return mergeResolvedWithSiblings(
            resolvedTarget,
            resolvedSiblings,
            hasSiblings,
          );
        }
      }

      return resolveEntries(
        node,
        nextScope,
        currentBaseUri,
        currentResource,
        stripAnchors,
      );
    } finally {
      activeNodes.delete(node);
    }
  };

  const resolveEntries = (
    node: SchemaObject,
    dynamicScope: AnchorFrame[],
    baseUri: string | undefined,
    lexicalResource: SchemaObject,
    stripAnchors: boolean,
  ): SchemaObject => {
    const out: SchemaObject = {};
    for (const [key, val] of Object.entries(node)) {
      if (stripAnchors && (key === "$dynamicAnchor" || key === "$anchor")) {
        continue;
      }
      out[key] = resolveValue(val, dynamicScope, baseUri, lexicalResource);
    }
    return out;
  };

  const resolveSiblings = (
    siblings: SchemaObject,
    dynamicScope: AnchorFrame[],
    baseUri: string | undefined,
    lexicalResource: SchemaObject,
    stripAnchors: boolean,
  ): SchemaObject => {
    const out: SchemaObject = {};
    for (const [key, val] of Object.entries(siblings)) {
      if (stripAnchors && (key === "$dynamicAnchor" || key === "$anchor")) {
        continue;
      }
      out[key] = resolveValue(val, dynamicScope, baseUri, lexicalResource);
    }
    return out;
  };

  const mergeResolvedWithSiblings = (
    resolvedTarget: unknown,
    resolvedSiblings: SchemaObject,
    hasSiblings: boolean,
  ): unknown => {
    if (!hasSiblings) return resolvedTarget;
    if (resolvedTarget === CIRCULAR_REF) {
      return { ...resolvedSiblings };
    }
    if (isPlainObject(resolvedTarget)) {
      return { ...resolvedTarget, ...resolvedSiblings };
    }
    return resolvedTarget;
  };

  return resolveObject(source, [], undefined, source, false) as T;
};
