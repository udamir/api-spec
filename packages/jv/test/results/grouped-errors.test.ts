import type { Segment } from "../../src/core/base.ts"
import fc from "fast-check"
import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { describeErrors, leven, type ErrorDescription } from "../../src/results/grouped-errors.ts"
import type { ValidationError } from "../../src/core/types.ts"

const require = createRequire(import.meta.url)
type Reference = (
  schema: unknown,
  errors: readonly ValidationError[],
  options: { propertyPath: readonly Segment[]; targetValue: unknown },
) => ErrorDescription[]
const reference = require("@stoplight/better-ajv-errors") as Reference
const referenceLeven = createRequire(require.resolve("@stoplight/better-ajv-errors"))("leven") as (
  a: string,
  b: string,
) => number

const AjvBase = require("ajv").default as new (options: object) => {
  compile: (schema: unknown) => ((value: unknown) => boolean) & { errors?: ValidationError[] | null }
}
const addFormats = require("ajv-formats") as (ajv: unknown) => void
const ajvErrors = require("ajv-errors") as (ajv: unknown) => void

/** Spectral's default Ajv instance with `allErrors` (spectral-functions src/schema/ajv.ts). */
const ajv = new AjvBase({
  allErrors: true,
  meta: true,
  messages: true,
  strict: false,
  allowUnionTypes: true,
  logger: false,
})
addFormats(ajv)
ajvErrors(ajv)

const ajvErrorsOf = (schema: unknown, value: unknown): ValidationError[] => {
  const validate = ajv.compile(schema)
  validate(value)
  return validate.errors ?? []
}

const error = (
  keyword: string,
  instancePath: string,
  message: string,
  params: Record<string, unknown> = {},
): ValidationError => ({ keyword, instancePath, schemaPath: `#/${keyword}`, params, message })

/** One enum error with these allowed values. */
const enumErrors = (instancePath: string, allowedValues: unknown): ValidationError[] => [
  error("enum", instancePath, "must be equal to one of the allowed values", { allowedValues }),
]

/** Our port and better-ajv-errors 1.0.3 agree, and the port gives `expected`. */
const expectBetter = (
  errors: readonly ValidationError[],
  path: readonly Segment[],
  value: unknown,
  expected: readonly ErrorDescription[],
): void => {
  const ours = describeErrors(structuredClone(errors), path, value)
  expect(ours).toEqual(reference(null, structuredClone(errors), { propertyPath: path, targetValue: value }))
  expect(ours).toEqual(expected)
}

describe("leven", () => {
  it("computes the Levenshtein distance", () => {
    expect(leven("", "")).toBe(0)
    expect(leven("abc", "abc")).toBe(0)
    expect(leven("", "abc")).toBe(3)
    expect(leven("abc", "")).toBe(3)
    expect(leven("kitten", "sitting")).toBe(3)
    expect(leven("sitting", "kitten")).toBe(3)
    expect(leven("abcdef", "abXdef")).toBe(1)
    expect(leven("prefix-a", "prefix-")).toBe(1)
    expect(leven("aaa", "aaaa")).toBe(1)
    expect(leven("flaw", "lawn")).toBe(2)
    expect(leven("😀a", "😁a")).toBe(1)
  })

  it("equals leven 3.1.0 on arbitrary strings", () => {
    const text = fc.string({ unit: fc.constantFrom("a", "b", "c", "é", "\ud83d", "\ude00"), maxLength: 12 })
    fc.assert(
      fc.property(text, text, (a, b) => leven(a, b) === referenceLeven(a, b)),
      { seed: 42, numRuns: 500 },
    )
    fc.assert(
      fc.property(
        fc.string({ unit: "binary", maxLength: 20 }),
        fc.string({ unit: "binary", maxLength: 20 }),
        (a, b) => {
          expect(leven(a, b)).toBe(referenceLeven(a, b))
        },
      ),
      { seed: 7, numRuns: 300 },
    )
  })
})

describe("describeErrors", () => {
  it("returns nothing without errors", () => {
    expectBetter([], [], {}, [])
  })

  it("words type errors by the property name, the last path segment or the value", () => {
    expectBetter([error("type", "", "must be object", { type: "object" })], [], 1, [
      { error: "Value type must be object", path: "" },
    ])
    expectBetter([error("type", "", "must be object")], ["paths", "/a"], 1, [
      { error: '"/a" property type must be object', path: "" },
    ])
    expectBetter([error("type", "", "must be object")], ["tags", 0], 1, [
      { error: '"0" property type must be object', path: "" },
    ])
    expectBetter([error("type", "/a/b", "must be string")], ["x"], { a: { b: 1 } }, [
      { error: '"b" property type must be string', path: "/a/b" },
    ])
  })

  it("words additionalProperties, errorMessage and the other keywords", () => {
    const errors = [
      error("additionalProperties", "", "must NOT have additional properties", { additionalProperty: "extra" }),
      error("errorMessage", "", "Custom 'message' NOT cleaned"),
      error("required", "", "must have required property 'name'", { missingProperty: "name" }),
      error("maxItems", "/list", "must NOT have more than 2 items", { limit: 2 }),
    ]
    expectBetter(errors, [], { list: [1, 2, 3] }, [
      { error: 'Property "extra" is not expected to be here', path: "" },
      { error: "Custom 'message' NOT cleaned", path: "" },
      { error: 'Object must have required property "name"', path: "" },
      { error: '"list" property must not have more than 2 items', path: "/list" },
    ])
    expectBetter([error("minLength", "", "must NOT have fewer than 2 characters")], [], "a", [
      { error: "String must not have fewer than 2 characters", path: "" },
    ])
    expectBetter([error("minimum", "", "must be >= 2")], [], undefined, [{ error: "Undefined must be >= 2", path: "" }])
  })

  it("drops the errors of an anyOf level that has deeper errors, and keeps them otherwise", () => {
    const deeper = [
      error("anyOf", "/a", "must match a schema in anyOf"),
      error("type", "/a/b", "must be string"),
      error("type", "/a", "must be array"),
    ]
    expectBetter(deeper, [], { a: { b: 1 } }, [{ error: '"b" property type must be string', path: "/a/b" }])
    expectBetter([error("anyOf", "", "must match a schema in anyOf"), error("type", "", "must be array")], [], 1, [
      { error: "Number must match a schema in anyOf", path: "" },
      { error: "Value type must be array", path: "" },
    ])
  })

  it("drops enum-only levels that have siblings", () => {
    const errors = [
      error("enum", "/a", "must be equal to one of the allowed values", { allowedValues: ["x"] }),
      error("type", "/b", "must be string"),
    ]
    expectBetter(errors, [], { a: "y", b: 1 }, [{ error: '"b" property type must be string', path: "/b" }])
    const twoEnums = [
      error("enum", "/a", "must be equal to one of the allowed values", { allowedValues: ["x"] }),
      error("enum", "/b", "must be equal to one of the allowed values", { allowedValues: ["y"] }),
    ]
    expectBetter(twoEnums, [], { a: "z", b: "z" }, [
      {
        error: '"b" property must be equal to one of the allowed values: "y"',
        path: "/b",
        suggestion: 'Did you mean "y"?',
      },
    ])
  })

  it("merges the enum errors of one level and suggests the closest allowed string", () => {
    const errors = [
      error("enum", "/kind", "must be equal to one of the allowed values", { allowedValues: ["apple", "banana", 1] }),
      error("enum", "/kind", "must be equal to one of the allowed values", { allowedValues: ["banana", "cherry"] }),
    ]
    expectBetter(errors, [], { kind: "bananna" }, [
      {
        error: '"kind" property must be equal to one of the allowed values: "apple", "banana", 1, "cherry"',
        path: "/kind",
        suggestion: 'Did you mean "banana"?',
      },
    ])
  })

  it("suggests only a close match, or the single allowed value", () => {
    expectBetter(enumErrors("", ["ab", "cd"]), [], "zz", [
      { error: 'String must be equal to one of the allowed values: "ab", "cd"', path: "" },
    ])
    expectBetter(enumErrors("", ["abcdef"]), [], "zz", [
      {
        error: 'String must be equal to one of the allowed values: "abcdef"',
        path: "",
        suggestion: 'Did you mean "abcdef"?',
      },
    ])
    expectBetter(enumErrors("", [1, 2]), [], "1", [
      { error: "String must be equal to one of the allowed values: 1, 2", path: "" },
    ])
    expectBetter(enumErrors("", ["a", "b"]), [], 3, [
      { error: 'Number must be equal to one of the allowed values: "a", "b"', path: "" },
    ])
    expectBetter(enumErrors("", [null, { a: 1 }, [1]]), [], {}, [
      { error: 'Object must be equal to one of the allowed values: null, {"a":1}, [1]', path: "" },
    ])
  })

  it("accepts a non-array allowedValues and prints unserializable values as empty", () => {
    const errors = [
      error("enum", "", "must be equal to one of the allowed values", { allowedValues: "only" }),
      error("enum", "", "must be equal to one of the allowed values", { allowedValues: [undefined] }),
    ]
    expectBetter(errors, [], "onyl", [
      {
        error: 'String must be equal to one of the allowed values: "only", ',
        path: "",
        suggestion: 'Did you mean "only"?',
      },
    ])
  })

  it("reads the target value through escaped and missing pointer tokens", () => {
    expectBetter(enumErrors("/x/a~1b~0c", ["a/b"]), [], { x: { "a/b~c": "a/c" } }, [
      {
        error: '"a~1b~0c" property must be equal to one of the allowed values: "a/b"',
        path: "/x/a~1b~0c",
        suggestion: 'Did you mean "a/b"?',
      },
    ])
    expectBetter(enumErrors("/x/y", ["a/b"]), [], { x: "text" }, [
      { error: '"y" property must be equal to one of the allowed values: "a/b"', path: "/x/y" },
    ])
    expectBetter(enumErrors("/x/y/z", ["a/b"]), [], { x: null }, [
      { error: '"z" property must be equal to one of the allowed values: "a/b"', path: "/x/y/z" },
    ])
  })

  it("groups array items with their index and skips paths it cannot split", () => {
    const errors = [
      error("type", "/items/0", "must be string"),
      error("type", "/items/0/name", "must be string"),
      error("type", "/~1", "must be string"),
      error("type", "/", "must be string"),
    ]
    expectBetter(errors, [], { items: [{ name: 1 }] }, [
      { error: '"0" property type must be string', path: "/items/0" },
      { error: '"name" property type must be string', path: "/items/0/name" },
    ])
  })

  it("words real Ajv errors as better-ajv-errors does", () => {
    const schema = {
      type: "object",
      required: ["id"],
      additionalProperties: false,
      properties: {
        id: { type: "integer" },
        tags: { type: "array", items: { enum: ["red", "green"] }, maxItems: 2 },
        size: {
          anyOf: [
            { type: "string", pattern: "^s" },
            { type: "number", minimum: 3 },
          ],
        },
        nested: { type: "object", properties: { a: { const: 1 }, b: { not: { type: "string" } } } },
      },
    }
    const value = { tags: ["red", "gren", "blue"], size: "x", nested: { a: 2, b: "s" }, other: true }
    const errors = ajvErrorsOf(schema, value)
    const ours = describeErrors(structuredClone(errors), ["root"], value)
    expect(ours).toEqual(reference(schema, structuredClone(errors), { propertyPath: ["root"], targetValue: value }))
    // "/tags/1" and "/tags/2" are enum-only siblings of "/tags" in the tree: they are dropped
    expect(ours.map((e) => e.error)).toEqual([
      '"root" property must have required property "id"',
      'Property "other" is not expected to be here',
      '"tags" property must not have more than 2 items',
      '"size" property must match pattern "^s"',
      '"size" property type must be number',
      '"size" property must match a schema in anyOf',
      '"a" property must be equal to constant',
      '"b" property must not be valid',
    ])
  })
})
