import { describe, expect, it } from "vite-plus/test"
import { convertThen } from "../../../src/convert/declarative/functions.ts"

const then = (item: unknown, keys = false) => convertThen(item, keys)

describe("convertThen", () => {
  it("converts the presence functions on the target, a field and keys", () => {
    expect(then({ function: "truthy" })).toEqual({ check: { truthy: true }, issues: [] })
    expect(then({ field: "summary", function: "falsy" })).toEqual({
      check: { field: "summary", falsy: true },
      issues: [],
    })
    expect(then({ field: "a.b", function: "defined" })).toEqual({ check: { field: "a.b", defined: true }, issues: [] })
    expect(then({ field: "@key", function: "undefined" })).toEqual({
      check: { keys: true, undefined: true },
      issues: [],
    })
    expect(then({ function: "truthy" }, true)).toEqual({ check: { field: "@key", truthy: true }, issues: [] })
  })

  it("converts the value functions", () => {
    expect(then({ function: "pattern", functionOptions: { match: "^a", notMatch: "b$" } })).toEqual({
      check: { pattern: "^a", notPattern: "b$" },
      issues: [],
    })
    expect(then({ function: "casing", functionOptions: { type: "kebab" } })).toMatchObject({
      check: { casing: "kebab" },
    })
    expect(then({ function: "casing", functionOptions: { type: "camel", disallowDigits: true } })).toMatchObject({
      check: { casing: { type: "camel", digits: false } },
    })
    expect(then({ function: "casing", functionOptions: { type: "cobol" } })).toMatchObject({
      check: { casing: "upper-kebab" },
    })
    expect(then({ function: "casing", functionOptions: { type: "camel", separator: { char: "-" } } })).toMatchObject({
      failure: "unsupported-option",
    })
    expect(then({ function: "enumeration", functionOptions: { values: ["a"] } })).toMatchObject({
      check: { enum: ["a"] },
    })
    expect(then({ function: "length", functionOptions: { min: 1, max: 3 } })).toMatchObject({
      check: { length: { min: 1, max: 3 } },
    })
    expect(then({ function: "or", functionOptions: { properties: ["a", "b"] } })).toMatchObject({
      check: { or: ["a", "b"] },
    })
    expect(then({ function: "xor", functionOptions: { properties: ["a", "b"] } })).toMatchObject({
      check: { xor: ["a", "b"] },
    })
    expect(then({ function: "schema", functionOptions: { schema: { type: "string" } } })).toEqual({
      check: { schema: { type: "string" } },
      issues: [],
    })
  })

  it("lists what converts approximately", () => {
    expect(then({ function: "schema", functionOptions: { schema: {}, dialect: "draft7", allErrors: true } })).toEqual({
      check: { schema: {} },
      issues: [
        { reason: "unsupported-option", note: `the option "dialect" of schema has no native counterpart` },
        { reason: "unsupported-option", note: `the option "allErrors" of schema has no native counterpart` },
      ],
    })
    expect(then({ function: "alphabetical", functionOptions: { keyedBy: "name" } })).toMatchObject({
      check: { sortOrder: { direction: "asc", property: "name" } },
      issues: [{ reason: "unsupported-option" }],
    })
    expect(then({ function: "alphabetical" })).toMatchObject({ check: { sortOrder: "asc" } })
    expect(then({ function: "truthy", functionOptions: { extra: 1 } })).toMatchObject({
      issues: [{ note: `the option "extra" of truthy has no native counterpart` }],
    })
  })

  it("converts unused reusable objects with a step and typed enums to a catalog rule", () => {
    expect(
      then({ function: "unreferencedReusableObject", functionOptions: { reusableObjectsLocation: "#/x" } }),
    ).toEqual({
      check: { references: "used" },
      issues: [],
      step: "*",
    })
    expect(then({ field: "x", function: "unreferencedReusableObject" })).toEqual({
      failure: "unsupported-path",
      note: "unreferencedReusableObject on a field",
    })
    expect(then({ function: "typedEnum" })).toMatchObject({ catalog: "schema-enum-matches-type" })
  })

  it("fails on what does not convert", () => {
    expect(then("x")).toMatchObject({ failure: "unsupported-option" })
    expect(then({ function: "custom" })).toMatchObject({ failure: "custom-function", note: `the function "custom"` })
    expect(then({})).toMatchObject({ failure: "custom-function" })
    expect(then({ field: "a", function: "truthy" }, true)).toMatchObject({ failure: "unsupported-path" })
    expect(then({ field: "$.a", function: "truthy" })).toMatchObject({ failure: "unsupported-path" })
    expect(then({ function: "casing", functionOptions: { type: "train" } })).toMatchObject({
      failure: "unsupported-option",
    })
    expect(then({ function: "pattern" })).toMatchObject({ failure: "unsupported-option" })
    expect(then({ function: "pattern", functionOptions: { notMatch: "(" } })).toMatchObject({
      failure: "unsupported-option",
      note: `the regular expression "("`,
    })
    expect(then({ function: "length" })).toMatchObject({ failure: "unsupported-option" })
    expect(then({ function: "or", functionOptions: { properties: ["a"] } })).toMatchObject({
      failure: "unsupported-option",
    })
    expect(then({ function: "schema" })).toMatchObject({ failure: "unsupported-option" })
    expect(then({ function: "enumeration" })).toMatchObject({ failure: "unsupported-option" })
  })
})
