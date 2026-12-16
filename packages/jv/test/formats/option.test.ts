// The `ignoreFormats` option: `true` is Ajv's `validateFormats: false` (no `format` checks, no ajv-formats `format*imum`
// checks, no format checks in the meta-schemas), differential against Ajv configured that way.

import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { DocumentValidator } from "../../src/document/validator.ts"
import { metaRegistry } from "../../src/compile/meta.ts"
import { SchemaValidator } from "../../src/standalone/validator.ts"
import type { ValidationError, CheckResult, DialectName } from "../../src/core/types.ts"
import { standardDraft04 } from "../oracle.ts"

const require = createRequire(import.meta.url)
const AjvBase = require("ajv").default
const Ajv2020 = require("ajv/dist/2020").default
const addFormats = require("ajv-formats")
const ajvErrors = require("ajv-errors")

interface AjvFunction {
  (value: unknown): boolean
  errors?: ValidationError[] | null
}
interface AjvInstance {
  compile(schema: unknown): AjvFunction
  addSchema(schema: unknown, key?: string): unknown
}

/** Spectral's Ajv instance (draft 7 default or 2020-12) with `validateFormats` set. */
const ajvFor = (dialect: DialectName, allErrors: boolean, validateFormats: boolean): AjvInstance => {
  const Ajv = dialect === "draft2020-12" ? Ajv2020 : AjvBase
  const ajv = new Ajv({
    allErrors,
    meta: true,
    messages: true,
    strict: false,
    allowUnionTypes: true,
    logger: false,
    unicodeRegExp: false,
    validateFormats,
  }) as AjvInstance
  addFormats(ajv)
  if (allErrors) ajvErrors(ajv)
  if (Ajv === AjvBase) {
    standardDraft04(ajv)
    ajv.addSchema(require("ajv/dist/refs/json-schema-draft-06.json"))
  }
  return ajv
}

const strip = (errors: readonly ValidationError[]): unknown[] =>
  errors.map(({ instancePath, schemaPath, keyword, params, message }) => ({
    instancePath,
    schemaPath,
    keyword,
    params,
    message,
  }))

/** Ajv's outcome: `null` (valid), the errors, or the message it throws. */
const ajvOutcome = (ajv: AjvInstance, schema: unknown, value: unknown): unknown => {
  let validate: AjvFunction
  try {
    validate = ajv.compile(schema)
  } catch (error) {
    return (error as Error).message
  }
  return validate(value) ? null : strip(validate.errors ?? [])
}

/** The outcome without schema paths (also those of the errors an `errorMessage` lists in its params). */
const withoutPaths = (outcome: unknown): unknown =>
  JSON.parse(JSON.stringify(outcome, (key, value: unknown) => (key === "schemaPath" ? undefined : value)))

const mine = (result: CheckResult): unknown => {
  if (result === null || result === "skip") return result
  return Array.isArray(result) ? strip(result) : result.message
}

const CASES: readonly (readonly [string, unknown, unknown])[] = [
  ["string format", { type: "string", format: "date" }, "not a date"],
  ["number format", { type: "integer", format: "int32" }, 2 ** 40],
  ["unknown format", { format: "unknown-format" }, "x"],
  ["formatMaximum", { type: "string", format: "date", formatMaximum: "2020-01-01" }, "2021-01-01"],
  ["formatMinimum without compare", { type: "string", format: "email", formatMinimum: "a" }, "b"],
  ["formatExclusiveMaximum of a number format", { format: "int32", formatExclusiveMaximum: "1" }, "2"],
  ["formatMaximum without format", { type: "string", formatMaximum: "2020-01-01" }, "2021-01-01"],
  ["nested", { properties: { a: { format: "uuid" }, b: { type: "number" } } }, { a: "x", b: "y" }],
]

describe("ignoreFormats (Ajv's validateFormats: false)", () => {
  for (const dialect of ["draft7", "draft2020-12"] as const)
    for (const allErrors of [false, true])
      for (const [name, schema, value] of CASES)
        it(`${name} (${dialect}, allErrors ${allErrors})`, () => {
          for (const validateFormats of [true, false]) {
            const expected = ajvOutcome(ajvFor(dialect, allErrors, validateFormats), schema, value)
            const validator = new SchemaValidator({ ignoreFormats: !validateFormats })
            expect(mine(validator.check(schema, value, { dialect, allErrors }))).toEqual(expected)
          }
        })

  it("has no format errors where formats are checked by default", () => {
    const schema = { type: "string", format: "date-time" }
    expect(new SchemaValidator().check(schema, "x")).not.toBeNull()
    expect(new SchemaValidator({ ignoreFormats: true }).check(schema, "x")).toBeNull()
  })

  it("does not check formats in the draft-06 meta-schema Spectral adds with addSchema", () => {
    // draft-06's `pattern` has `format: "regex"`: ajv-formats rejects `\Z`, a JavaScript regex accepts it
    const schema = { $schema: "http://json-schema.org/draft-06/schema#", type: "string", pattern: "a\\Z" }
    for (const validateFormats of [true, false]) {
      const expected = ajvOutcome(ajvFor("draft7", false, validateFormats), schema, "aZ")
      expect(mine(new SchemaValidator({ ignoreFormats: !validateFormats }).check(schema, "aZ"))).toEqual(expected)
    }
    expect(mine(new SchemaValidator().check(schema, "aZ"))).toMatch(/^schema is invalid/)
  })

  it("checks no formats in a meta-schema referenced from a validated schema", () => {
    const schema = { $ref: "http://json-schema.org/draft-06/schema#" }
    const value = { pattern: "a\\Z" }
    for (const validateFormats of [true, false]) {
      const expected = ajvOutcome(ajvFor("draft7", false, validateFormats), schema, value)
      expect(mine(new SchemaValidator({ ignoreFormats: !validateFormats }).check(schema, value))).toEqual(expected)
    }
    expect(new SchemaValidator().check(schema, value)).not.toBeNull()
    expect(new SchemaValidator({ ignoreFormats: true }).check(schema, value)).toBeNull()
  })

  it("keeps one meta-schema registry per formats setting", () => {
    expect(metaRegistry("auto", false)).not.toBe(metaRegistry("auto"))
    expect(metaRegistry("auto", false)).toBe(metaRegistry("auto", false))
    expect(metaRegistry("auto", true)).toBe(metaRegistry("auto"))
  })

  it("keeps the prepared schemas of validators with different settings apart", () => {
    const schema = { type: "string", format: "date" }
    const withFormats = new SchemaValidator()
    const without = new SchemaValidator({ ignoreFormats: true })
    expect(withFormats.prepare(schema)).not.toBe(without.prepare(schema))
    expect(without.check(schema, "x")).toBeNull()
    expect(withFormats.check(schema, "x")).not.toBeNull()
    expect(without.check(schema, "x", { allErrors: true })).toBeNull()
  })
})

describe("DocumentValidator with ignoreFormats", () => {
  const document = {
    components: {
      schemas: {
        Date: { type: "string", format: "date" },
        Limited: { type: "string", format: "date", formatMaximum: "2020-01-01" },
        Message: { type: "string", format: "date", minLength: 3, errorMessage: "bad" },
        Holder: { type: "object", properties: { when: { $ref: "#/components/schemas/Date" } }, required: ["id"] },
      },
    },
  }
  const pointers = ["Date", "Limited", "Message", "Holder"].map((name) => `/components/schemas/${name}`)
  const values = ["x", "2021-01-01", "ab", { when: "x" }, 1]

  for (const allErrors of [false, true])
    for (const validateFormats of [true, false])
      it(`matches Ajv2020 (allErrors ${allErrors}, validateFormats ${validateFormats})`, () => {
        const ajv = ajvFor("draft2020-12", allErrors, validateFormats)
        ajv.addSchema(structuredClone(document), "doc")
        const validator = new DocumentValidator(document, {
          dialect: "draft2020-12",
          ignoreFormats: !validateFormats,
          metaValidation: "off",
        })
        for (const pointer of pointers) {
          const node = validator.nodeAt(pointer)
          expect(node).toBeDefined()
          for (const value of values) {
            const expected = ajvOutcome(ajv, { $ref: `doc#${pointer}` }, value)
            const actual = mine(validator.check(node!, value, { allErrors }))
            // schema paths differ (Ajv's start at the referencing schema): compare everything else
            expect({ pointer, value, errors: withoutPaths(actual) }).toEqual({
              pointer,
              value,
              errors: withoutPaths(expected),
            })
          }
        }
      })
})
