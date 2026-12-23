import { describe, expect, it } from "vitest";
import { convertToTypes, generateInterface } from "./convertToTypes.js";

describe("convertToTypes", () => {
  it("should use GeneratedType as default type name", () => {
    const result = convertToTypes({ id: 1, name: "test" });
    expect(result.lines[0]).toBe(
      "type GeneratedType = {\n  id: number;\n  name: string;\n};",
    );
  });

  it("should use custom type name when provided", () => {
    const result = convertToTypes({ id: 1, name: "test" }, "ErrorDetails");
    expect(result.lines[0]).toBe(
      "type ErrorDetails = {\n  id: number;\n  name: string;\n};",
    );
  });

  it("should use custom type name for primitive values", () => {
    const result = convertToTypes("hello", "MyString");
    expect(result.lines[0]).toBe("type MyString = string;");
  });

  it("should use custom type name for arrays", () => {
    const result = convertToTypes([1, 2, 3], "NumberList");
    expect(result.lines[0]).toBe("type NumberList = number[];");
  });

  it("should use custom type name for null", () => {
    const result = convertToTypes(null, "NullType");
    expect(result.lines[0]).toBe("type NullType = null;");
  });

  it("should sanitize type names with spaces into PascalCase", () => {
    const result = convertToTypes({ id: 1 }, "Root Schema");
    expect(result.lines[0]).toMatch(/^type RootSchema = /);
  });

  it("should sanitize type names with special characters", () => {
    const result = convertToTypes({ id: 1 }, "my-error_type.v2");
    expect(result.lines[0]).toMatch(/^type MyErrorTypeV2 = /);
  });

  it("should fall back to GeneratedType for names starting with digits", () => {
    const result = convertToTypes({ id: 1 }, "123invalid");
    expect(result.lines[0]).toMatch(/^type GeneratedType = /);
  });

  it("should fall back to GeneratedType for empty string", () => {
    const result = convertToTypes({ id: 1 }, "");
    expect(result.lines[0]).toMatch(/^type GeneratedType = /);
  });

  it("should fall back to GeneratedType for all-special-chars name", () => {
    const result = convertToTypes({ id: 1 }, "---");
    expect(result.lines[0]).toMatch(/^type GeneratedType = /);
  });
});

describe("generateInterface", () => {
  it("should handle primitive types", () => {
    const input = {
      string: "hello",
      number: 42,
      boolean: true,
      null: null,
    };

    const expected = [
      "{",
      "  string: string;",
      "  number: number;",
      "  boolean: boolean;",
      "  null: null;",
      "}",
    ].join("\n");

    expect(generateInterface(input)).toBe(expected);
  });

  it("should handle nested objects", () => {
    const input = {
      user: {
        name: "John",
        age: 30,
      },
    };

    const expected = [
      "{",
      "  user: {",
      "    name: string;",
      "    age: number;",
      "  };",
      "}",
    ].join("\n");

    expect(generateInterface(input)).toBe(expected);
  });

  it("should handle arrays", () => {
    const input = {
      numbers: [1, 2, 3],
      empty: [],
      objects: [{ id: 1 }],
    };

    const expected = [
      "{",
      "  numbers: number[];",
      "  empty: any[];",
      "  objects: {",
      "    id: number;",
      "  }[];",
      "}",
    ].join("\n");

    expect(generateInterface(input)).toBe(expected);
  });

  it("should quote keys that are not valid identifiers", () => {
    const input = {
      "content-type": "text/html",
      "2fa": true,
      "first name": "John",
      'say "hi"': 1,
      "": null,
      _id: 1,
      $ref: "a",
      class: "b",
    };

    const expected = [
      "{",
      '  "content-type": string;',
      '  "2fa": boolean;',
      '  "first name": string;',
      '  "say \\"hi\\"": number;',
      '  "": null;',
      "  _id: number;",
      "  $ref: string;",
      "  class: string;",
      "}",
    ].join("\n");

    expect(generateInterface(input)).toBe(expected);
  });

  it("should quote keys of nested objects and objects in arrays", () => {
    const input = { "x-meta": { "a.b": 1 }, items: [{ "c/d": true }] };

    const expected = [
      "{",
      '  "x-meta": {',
      '    "a.b": number;',
      "  };",
      "  items: {",
      '    "c/d": boolean;',
      "  }[];",
      "}",
    ].join("\n");

    expect(generateInterface(input)).toBe(expected);
  });
});
