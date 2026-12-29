// biome-ignore-all lint/suspicious/noExplicitAny: Allow any type
import { describe, expect, it } from "vitest";
import { CIRCULAR_REF } from "../../graphql/constants.js";
import { dereference } from "./index.js";

// structuredClone avoids hitting the module-level cache across tests
const deref = (schema: Record<string, any>) =>
  dereference(structuredClone(schema)) as Promise<Record<string, any>>;

describe("dereference", () => {
  it("should preserve sibling properties on $ref", async () => {
    const result = await deref({
      components: {
        schemas: {
          Child: { type: "string" },
          ObjectContainingRef: {
            type: "object",
            properties: {
              child: {
                $ref: "#/components/schemas/Child",
                description: "Override description",
              },
            },
          },
        },
      },
    });

    expect(
      result.components.schemas.ObjectContainingRef.properties.child,
    ).toEqual({
      type: "string",
      description: "Override description",
    });
  });

  it("should preserve sibling properties in nested $ref chains", async () => {
    const result = await deref({
      components: {
        schemas: {
          Child: { type: "string" },
          ObjectContainingRef: {
            type: "object",
            properties: {
              child: {
                $ref: "#/components/schemas/Child",
                description: "Description for child",
              },
            },
          },
          Parent: {
            type: "object",
            properties: {
              childObjectRef: {
                $ref: "#/components/schemas/ObjectContainingRef",
              },
            },
          },
        },
      },
    });

    const child =
      result.components.schemas.Parent.properties.childObjectRef.properties
        .child;
    expect(child.type).toBe("string");
    expect(child.description).toBe("Description for child");
  });

  it("should let sibling description override the referenced schema description", async () => {
    const result = await deref({
      components: {
        schemas: {
          Pet: {
            type: "object",
            description: "Original pet description",
            properties: { name: { type: "string" } },
          },
        },
      },
      paths: {
        "/pets": {
          get: {
            responses: {
              "200": {
                content: {
                  "application/json": {
                    schema: {
                      $ref: "#/components/schemas/Pet",
                      description: "Overridden description",
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const schema =
      result.paths["/pets"].get.responses["200"].content["application/json"]
        .schema;
    expect(schema.description).toBe("Overridden description");
    expect(schema.properties.name.type).toBe("string");
  });

  it("should preserve siblings through array item $refs", async () => {
    const result = await deref({
      components: {
        schemas: {
          Child: { type: "string" },
          ObjectContainingRef: {
            type: "object",
            properties: {
              child: {
                $ref: "#/components/schemas/Child",
                description: "Array item child desc",
              },
            },
          },
        },
      },
      paths: {
        "/items": {
          get: {
            responses: {
              "200": {
                content: {
                  "application/json": {
                    schema: {
                      type: "array",
                      items: {
                        $ref: "#/components/schemas/ObjectContainingRef",
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const items =
      result.paths["/items"].get.responses["200"].content["application/json"]
        .schema.items;
    expect(items.properties.child.type).toBe("string");
    expect(items.properties.child.description).toBe("Array item child desc");
  });

  it("should preserve siblings on circular $ref", async () => {
    const result = await deref({
      definitions: {
        Node: {
          type: "object",
          properties: {
            parent: {
              $ref: "#/definitions/Node",
              description: "The parent node",
            },
            name: { type: "string" },
          },
        },
      },
    });

    expect(result.definitions.Node.properties.parent).toEqual({
      description: "The parent node",
    });
  });

  it("should preserve multiple sibling properties alongside $ref", async () => {
    const result = await deref({
      components: {
        schemas: {
          Base: {
            type: "object",
            properties: { id: { type: "string" } },
          },
        },
      },
      result: {
        $ref: "#/components/schemas/Base",
        description: "desc",
        summary: "sum",
      },
    });

    expect(result.result.type).toBe("object");
    expect(result.result.description).toBe("desc");
    expect(result.result.summary).toBe("sum");
  });

  it("should preserve siblings in all #2191 variants", async () => {
    const result = await deref({
      components: {
        schemas: {
          Child: { type: "string" },
          ObjectContainingRef: {
            type: "object",
            properties: {
              child: {
                $ref: "#/components/schemas/Child",
                description: "Description for ObjectContainingRef.child",
              },
            },
          },
          Parent: {
            type: "object",
            properties: {
              childObject: {
                type: "object",
                properties: {
                  child: {
                    $ref: "#/components/schemas/Child",
                    description: "Inline description for childObject.child",
                  },
                },
              },
              childObjectRef: {
                $ref: "#/components/schemas/ObjectContainingRef",
              },
              childObjectArray: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    child: {
                      $ref: "#/components/schemas/Child",
                      description:
                        "Inline description for childObjectArray.[].child",
                    },
                  },
                },
              },
              childObjectArrayRef: {
                type: "array",
                items: {
                  $ref: "#/components/schemas/ObjectContainingRef",
                },
              },
            },
          },
        },
      },
    });

    const parent = result.components.schemas.Parent;

    expect(parent.properties.childObject.properties.child.description).toBe(
      "Inline description for childObject.child",
    );
    expect(parent.properties.childObjectRef.properties.child.description).toBe(
      "Description for ObjectContainingRef.child",
    );
    expect(
      parent.properties.childObjectArray.items.properties.child.description,
    ).toBe("Inline description for childObjectArray.[].child");
    expect(
      parent.properties.childObjectArrayRef.items.properties.child.description,
    ).toBe("Description for ObjectContainingRef.child");
  });

  it("should not merge siblings when $ref resolves to a non-object", async () => {
    const result = await deref({
      definitions: {
        value: "just a string",
      },
      root: {
        $ref: "#/definitions/value",
        description: "should be ignored",
      },
    });

    expect(result.root).toBe("just a string");
  });

  describe("$dynamicRef and $dynamicAnchor", () => {
    it("should resolve OpenAPI 3.1 generic wrapper with distinct dynamic overrides without cross-contamination", async () => {
      const result = await deref({
        openapi: "3.1.0",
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
                total: { type: "number" },
              },
            },
            PagedResponse: {
              type: "object",
              $defs: {
                item: {
                  $dynamicAnchor: "item",
                  type: "object",
                  description: "Default item",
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
              $ref: "#/components/schemas/PagedResponse",
              $defs: {
                item: {
                  $dynamicAnchor: "item",
                  $ref: "#/components/schemas/Order",
                },
              },
            },
          },
        },
        paths: {
          "/users": {
            get: {
              responses: {
                "200": {
                  content: {
                    "application/json": {
                      schema: {
                        $ref: "#/components/schemas/UserPagedResponse",
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });

      const { PagedResponse, UserPagedResponse, OrderPagedResponse } =
        result.components.schemas;

      // Default template retains default anchor target
      expect(PagedResponse.properties.data.items).toEqual({
        type: "object",
        description: "Default item",
      });

      // UserPagedResponse gets User items
      expect(UserPagedResponse.properties.data.items.properties).toHaveProperty(
        "email",
      );
      expect(UserPagedResponse.properties.total).toEqual({ type: "integer" });

      // OrderPagedResponse gets Order items independently
      expect(
        OrderPagedResponse.properties.data.items.properties,
      ).toHaveProperty("orderId");
      expect(
        OrderPagedResponse.properties.data.items.properties,
      ).not.toHaveProperty("email");

      // Path response referencing UserPagedResponse also sees User items
      expect(
        result.paths["/users"].get.responses["200"].content["application/json"]
          .schema.properties.data.items.properties,
      ).toHaveProperty("email");
    });

    it("should resolve $dynamicRef inside allOf generic composition", async () => {
      const result = await deref({
        components: {
          schemas: {
            User: {
              type: "object",
              properties: { name: { type: "string" } },
            },
            Envelope: {
              type: "object",
              $defs: {
                payload: {
                  $dynamicAnchor: "payload",
                  type: "object",
                },
              },
              properties: {
                payload: { $dynamicRef: "#payload" },
              },
            },
            UserEnvelope: {
              $defs: {
                payload: {
                  $dynamicAnchor: "payload",
                  $ref: "#/components/schemas/User",
                },
              },
              allOf: [
                { $ref: "#/components/schemas/Envelope" },
                {
                  type: "object",
                  properties: { requestId: { type: "string" } },
                },
              ],
            },
          },
        },
      });

      const userEnvelope = result.components.schemas.UserEnvelope;
      expect(userEnvelope.allOf[0].properties.payload.properties).toEqual({
        name: { type: "string" },
      });
      expect(userEnvelope.allOf[1].properties).toEqual({
        requestId: { type: "string" },
      });
    });

    it("should resolve $id URI references with $dynamicRef and $dynamicAnchor", async () => {
      const result = await deref({
        $id: "https://example.com/root",
        $defs: {
          paged: {
            $id: "paged-response",
            type: "object",
            $defs: {
              item: {
                $dynamicAnchor: "item",
                type: "string",
              },
            },
            properties: {
              items: {
                type: "array",
                items: { $dynamicRef: "paged-response#item" },
              },
            },
          },
          item: {
            $dynamicAnchor: "item",
            type: "number",
          },
        },
        $ref: "paged-response",
      });

      expect(result.properties.items.items).toEqual({ type: "number" });
    });

    it("should choose the outermost $dynamicAnchor across 3 nested scopes", async () => {
      const result = await deref({
        components: {
          schemas: {
            Inner: {
              type: "object",
              $defs: {
                val: { $dynamicAnchor: "val", type: "boolean" },
              },
              properties: {
                value: { $dynamicRef: "#val" },
              },
            },
            Middle: {
              $ref: "#/components/schemas/Inner",
              $defs: {
                val: { $dynamicAnchor: "val", type: "number" },
              },
            },
            Outer: {
              $ref: "#/components/schemas/Middle",
              $defs: {
                val: { $dynamicAnchor: "val", type: "string" },
              },
            },
          },
        },
      });

      expect(result.components.schemas.Inner.properties.value).toEqual({
        type: "boolean",
      });
      expect(result.components.schemas.Middle.properties.value).toEqual({
        type: "number",
      });
      expect(result.components.schemas.Outer.properties.value).toEqual({
        type: "string",
      });
    });

    it("should not allow outer $dynamicAnchor to override a static $anchor", async () => {
      const result = await deref({
        components: {
          schemas: {
            Base: {
              type: "object",
              $defs: {
                meta: { $anchor: "meta", type: "string" },
              },
              properties: {
                meta: { $dynamicRef: "#meta" },
              },
            },
            Wrapper: {
              $ref: "#/components/schemas/Base",
              $defs: {
                meta: { $dynamicAnchor: "meta", type: "integer" },
              },
            },
          },
        },
      });

      expect(result.components.schemas.Wrapper.properties.meta).toEqual({
        type: "string",
      });
    });

    it("should preserve sibling properties on $dynamicRef", async () => {
      const result = await deref({
        components: {
          schemas: {
            Box: {
              type: "object",
              $defs: {
                content: {
                  $dynamicAnchor: "content",
                  type: "string",
                  description: "Original description",
                },
              },
              properties: {
                value: {
                  $dynamicRef: "#content",
                  description: "Overridden description",
                },
              },
            },
          },
        },
      });

      expect(result.components.schemas.Box.properties.value).toEqual({
        type: "string",
        description: "Overridden description",
      });
    });

    it("should resolve JSON Pointer $dynamicRef with escaped tokens", async () => {
      const result = await deref({
        components: {
          schemas: {
            "a/b~c": {
              type: "string",
              format: "uuid",
            },
            Holder: {
              type: "object",
              properties: {
                id: { $dynamicRef: "#/components/schemas/a~1b~0c" },
              },
            },
          },
        },
      });

      expect(result.components.schemas.Holder.properties.id).toEqual({
        type: "string",
        format: "uuid",
      });
    });

    it("should handle circular self-referencing $dynamicRef cleanly", async () => {
      const result = await deref({
        components: {
          schemas: {
            TreeNode: {
              $dynamicAnchor: "node",
              type: "object",
              properties: {
                label: { type: "string" },
                children: {
                  type: "array",
                  items: { $dynamicRef: "#node" },
                },
                parent: {
                  $dynamicRef: "#node",
                  description: "Parent node",
                },
              },
            },
          },
        },
      });

      const tree = result.components.schemas.TreeNode;
      expect(tree.properties.label).toEqual({ type: "string" });
      expect(tree.properties.children.items).toBe(CIRCULAR_REF);
      expect(tree.properties.parent).toEqual({ description: "Parent node" });
    });

    it("should ignore unresolved or prototype-property $dynamicRef targets safely", async () => {
      const result = await deref({
        components: {
          schemas: {
            Safe: {
              type: "object",
              properties: {
                missing: { $dynamicRef: "#doesNotExist" },
                proto: { $dynamicRef: "#/components/schemas/__proto__" },
                ctor: { $dynamicRef: "#/components/schemas/constructor" },
              },
            },
          },
        },
      });

      const props = result.components.schemas.Safe.properties;
      expect(props.missing).toEqual({ $dynamicRef: "#doesNotExist" });
      expect(props.proto).toEqual({
        $dynamicRef: "#/components/schemas/__proto__",
      });
      expect(props.ctor).toEqual({
        $dynamicRef: "#/components/schemas/constructor",
      });
    });
  });
});
