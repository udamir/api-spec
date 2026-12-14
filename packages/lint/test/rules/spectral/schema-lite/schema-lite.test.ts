// The lite validator against Ajv configured as spectral-core configures it for function schemas (allErrors, strict,
// ajv-errors, ajv-formats): the same error objects in the same order, and the same verdicts.

import { createRequire } from "node:module"
import fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { OPTION_SCHEMAS } from "../../../../src/rules/spectral/core/option-schemas.ts"
import { liteErrors } from "../../../../src/rules/spectral/schema-lite/errors.ts"
import { alwaysValid, codePoints, formatValid, isType } from "../../../../src/rules/spectral/schema-lite/keywords.ts"
import type { LiteError, LiteNode } from "../../../../src/rules/spectral/schema-lite/types.ts"
import { compileValid } from "../../../../src/rules/spectral/schema-lite/valid.ts"

const require = createRequire(import.meta.url)
const Ajv = require("ajv").default
const ajv = new Ajv({ allErrors: true, allowUnionTypes: true, strict: true, keywords: ["x-internal"] })
require("ajv-errors")(ajv)
require("ajv-formats")(ajv)

interface AjvErrorLike {
  readonly keyword: string
  readonly instancePath: string
  readonly schemaPath: string
  readonly params: Record<string, unknown>
  readonly message?: string
}

const shape = (errors: readonly (LiteError | AjvErrorLike)[]): unknown[] =>
  errors.map(({ keyword, instancePath, params, message }) => {
    const { errors: inner, ...rest } = params
    return { keyword, instancePath, message, params: rest, inner: Array.isArray(inner) ? inner.length : 0 }
  })

const compiled = new Map<LiteNode, (data: unknown) => boolean>()

const agree = (schema: LiteNode, data: unknown): void => {
  let validate = compiled.get(schema)
  if (validate === undefined) {
    validate = ajv.compile(structuredClone(schema)) as (data: unknown) => boolean
    compiled.set(schema, validate)
  }
  const valid = validate(data)
  const errors = (validate as unknown as { errors?: AjvErrorLike[] | null }).errors ?? []
  expect({ schema, data, errors: shape(liteErrors(schema, data)) }).toEqual({
    schema,
    data,
    errors: valid ? [] : shape(errors),
  })
  expect(compileValid(schema)(data)).toBe(valid)
}

const SCHEMAS: readonly LiteNode[] = [
  ...Object.values(OPTION_SCHEMAS),
  { type: ["object", "array"] },
  { type: ["array", "object", "string", "number"] },
  { type: "string", minLength: 1 },
  { type: "integer" },
  { type: "boolean" },
  { type: "object", additionalProperties: { type: "array", items: { type: "string" } } },
  {
    type: "object",
    properties: {
      url: { type: "string" },
      variables: {
        type: "object",
        additionalProperties: {
          type: "object",
          patternProperties: { "^x-": { type: "string" } },
          additionalProperties: false,
        },
      },
    },
    required: ["url"],
    errorMessage: "Invalid Server Object",
  },
  {
    type: "object",
    properties: {
      message: { oneOf: [{ type: "object" }, { type: "object", properties: { oneOf: { type: "array" } } }] },
    },
  },
  {
    type: "object",
    properties: { type: { oneOf: [{ type: "array", items: { type: "string" } }, { type: "string" }] } },
  },
  { oneOf: [{ type: "string" }, { type: "number" }, true] },
  { anyOf: [{ type: "string" }, true] },
  { anyOf: [{ type: "string" }, false] },
  { type: "object", properties: { a: false } },
  { type: "object", properties: { a: { type: "string", errorMessage: { _: "all of a", type: "type of a" } } } },
  { type: "object", properties: { a: { type: "string", maxLength: 1, minLength: 1 } }, errorMessage: { _: "outer" } },
  {
    type: "object",
    minProperties: 2,
    properties: { a: true },
    required: ["a"],
    errorMessage: { required: "needs a", minProperties: "two" },
  },
  { type: "array", minItems: 2 },
  { enum: [{ a: 1 }, [1], "x"] },
  { type: ["string", "number"], maxLength: 2, minLength: 1, format: "json-pointer-uri-fragment" },
  { type: ["array", "null"], minItems: 1 },
  { type: "object", patternProperties: { "^a": true, "^b": { type: "number" } }, additionalProperties: false },
]

const DATA: readonly unknown[] = [
  undefined,
  null,
  true,
  0,
  1.5,
  Number.POSITIVE_INFINITY,
  "",
  "x",
  "ab",
  "#/a~1b",
  "#/a b",
  [],
  ["a", 1],
  [1, 2],
  {},
  { a: 1 },
  { a: "x", b: "yy" },
  { b: 1, c: 2 },
  { type: "camel" },
  { type: "camel", separator: { char: "-", allowLeading: true } },
  { type: ["a", 1], separator: { char: "--" } },
  { values: ["a", 1, null, true] },
  { values: [{}] },
  { min: 1, max: "2" },
  { match: "x", notMatch: /y/ },
  { match: { test: 1 } },
  { properties: ["a", "b"] },
  { properties: ["a"] },
  { schema: {}, dialect: "draft7", allErrors: false },
  { schema: [], dialect: "x" },
  { reusableObjectsLocation: "#/components/schemas" },
  { reusableObjectsLocation: "#/a b" },
  { keyedBy: "a" },
  { keyedBy: 1, x: 2 },
  { url: "x", variables: { a: { "x-y": "z", other: 1 } } },
  { url: 1, variables: { a: { "x-y": 1 } } },
  { message: {} },
  { message: { oneOf: 1 } },
  { type: "a" },
  { type: 1 },
]

describe("liteErrors and compileValid", () => {
  it("give Ajv's errors and verdicts on Spectral's schemas", () => {
    for (const schema of SCHEMAS) for (const data of DATA) agree(schema, data)
  })

  it("agree with Ajv on generated values", () => {
    // Ajv's `enum` (fast-deep-equal) calls an own `toString`/`valueOf` member and throws; such values are left out
    const value = fc.jsonValue({ maxDepth: 3 }).filter((v) => !/"(toString|valueOf)"/.test(JSON.stringify(v)))
    const options = fc.oneof(
      value,
      fc.record(
        { type: fc.oneof(fc.constantFrom("camel", "flat", "x"), value), separator: value },
        { requiredKeys: [] },
      ),
      fc.record({ values: value, properties: value, match: value, min: value, max: value }, { requiredKeys: [] }),
    )
    fc.assert(
      fc.property(options, (data) => {
        for (const schema of SCHEMAS) agree(schema, data)
      }),
      { numRuns: 300 },
    )
  })

  it("covers the helpers", () => {
    expect(isType("unknown", 1)).toBe(false)
    expect(alwaysValid({})).toBe(true)
    expect(alwaysValid(false)).toBe(false)
    expect(codePoints("a\u{1F600}\uD800b\uDC00")).toBe(5)
    expect(formatValid("unknown-format", "x")).toBe(true)
    expect(liteErrors(false, 1)).toEqual([
      {
        keyword: "false schema",
        instancePath: "",
        schemaPath: "#/false schema",
        params: {},
        message: "boolean schema is false",
      },
    ])
    expect(compileValid(true)(1)).toBe(true)
  })
})
