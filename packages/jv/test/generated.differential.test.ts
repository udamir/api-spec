// oxlint-disable unicorn/no-thenable -- JSON Schema has a "then" keyword
// Differential test on generated schemas and values (fast-check): the standalone validator must return Ajv's
// verdict, error objects and compile errors (Spectral's Ajv instances), and Spectral's `schema` function results.

import { createRequire } from "node:module"
import * as fc from "fast-check"
import { beforeAll, describe, expect, it } from "vite-plus/test"
import { loadFallback, SchemaValidator, type AjvError, type DialectName } from "../src/index.ts"

const require = createRequire(import.meta.url)
const AjvBase = require("ajv").default
const Ajv2019 = require("ajv/dist/2019").default
const Ajv2020 = require("ajv/dist/2020").default
const AjvDraft4 = require("ajv-draft-04")
const addFormats = require("ajv-formats")
const ajvErrors = require("ajv-errors")
const spectralSchema = require("@stoplight/spectral-functions").schema

const DIALECTS: readonly DialectName[] = ["draft4", "draft7", "draft2019-09", "draft2020-12"]
const RUNS = Number(process.env["FAST_LINT_RUNS"] ?? (process.env["FAST_LINT_FULL"] === "1" ? 20000 : 1500))

/** Spectral's Ajv instance for a dialect (spectral-functions src/schema/ajv.ts). */
const ajvFor = (dialect: DialectName, allErrors: boolean) => {
  const Ajv =
    dialect === "draft4"
      ? AjvDraft4
      : dialect === "draft2019-09"
        ? Ajv2019
        : dialect === "draft2020-12"
          ? Ajv2020
          : AjvBase
  const ajv = new Ajv({
    allErrors,
    meta: true,
    messages: true,
    strict: false,
    allowUnionTypes: true,
    logger: false,
    unicodeRegExp: false,
  })
  addFormats(ajv)
  if (allErrors) ajvErrors(ajv)
  if (Ajv === AjvBase) {
    ajv.addSchema(require("@stoplight/spectral-functions/dist/schema/draft4.json"))
    ajv.addSchema(require("ajv/dist/refs/json-schema-draft-06.json"))
  }
  return ajv
}

const NAMES = ["a", "b", "c", "id", "x-y"]
const TYPES = ["string", "number", "integer", "boolean", "object", "array", "null"]
const FORMATS = [
  "date",
  "date-time",
  "time",
  "email",
  "uri",
  "uuid",
  "ipv4",
  "int32",
  "byte",
  "password",
  "regex",
  "unknown-format",
]
const PATTERNS = ["^a", "b$", "^[a-z]+$", "\\d", "("]

const leaf = fc.oneof(
  fc.record(
    {
      type: fc.oneof(
        fc.constantFrom(...TYPES),
        fc.uniqueArray(fc.constantFrom(...TYPES), { minLength: 1, maxLength: 3 }),
      ),
    },
    { requiredKeys: [] },
  ),
  fc.record({
    enum: fc.array(fc.oneof(fc.constantFrom("a", "b", 1, 2, null, true), fc.constant({ a: 1 })), {
      minLength: 0,
      maxLength: 3,
    }),
  }),
  fc.record({ const: fc.constantFrom("a", 1, null, [1], { a: 1 }) }),
  fc.record(
    {
      minimum: fc.integer({ min: -3, max: 3 }),
      maximum: fc.integer({ min: -3, max: 6 }),
      multipleOf: fc.constantFrom(1, 2, 0.5),
    },
    { requiredKeys: [] },
  ),
  fc.record(
    {
      exclusiveMinimum: fc.oneof(fc.boolean(), fc.integer({ min: -3, max: 3 })),
      minimum: fc.integer({ min: -3, max: 3 }),
    },
    { requiredKeys: [] },
  ),
  fc.record(
    {
      minLength: fc.nat(3),
      maxLength: fc.nat(5),
      pattern: fc.constantFrom(...PATTERNS),
      format: fc.constantFrom(...FORMATS),
    },
    { requiredKeys: [] },
  ),
  fc.record(
    {
      required: fc.uniqueArray(fc.constantFrom(...NAMES), { maxLength: 3 }),
      minProperties: fc.nat(2),
      maxProperties: fc.nat(3),
    },
    { requiredKeys: [] },
  ),
  fc.record({ minItems: fc.nat(2), maxItems: fc.nat(4), uniqueItems: fc.boolean() }, { requiredKeys: [] }),
  fc.record({ type: fc.constantFrom("string", "object"), nullable: fc.boolean() }),
  fc.constantFrom({}, true, false, { $ref: "#/definitions/d" }, { $ref: "#/definitions/missing" }),
)

const { schema: schemaArb } = fc.letrec((tie) => ({
  schema: fc.oneof({ depthSize: "small", withCrossShrink: true }, leaf, leaf, tie("applicator"), tie("applicator")),
  applicator: fc.oneof(
    fc.record(
      {
        properties: fc.dictionary(fc.constantFrom(...NAMES), tie("schema"), { maxKeys: 3 }),
        additionalProperties: tie("schema"),
        type: fc.constant("object"),
      },
      { requiredKeys: ["properties"] },
    ),
    fc.record(
      {
        patternProperties: fc.dictionary(fc.constantFrom("^a", "y$", "^i"), tie("schema"), { maxKeys: 2 }),
        propertyNames: tie("schema"),
      },
      { requiredKeys: [] },
    ),
    fc.record(
      {
        items: fc.oneof(tie("schema"), fc.array(tie("schema"), { maxLength: 2 })),
        additionalItems: tie("schema"),
        contains: tie("schema"),
      },
      { requiredKeys: [] },
    ),
    fc.record(
      {
        prefixItems: fc.array(tie("schema"), { maxLength: 2 }),
        unevaluatedItems: tie("schema"),
        minContains: fc.nat(2),
        maxContains: fc.nat(3),
      },
      { requiredKeys: [] },
    ),
    fc.record(
      { allOf: fc.array(tie("schema"), { minLength: 1, maxLength: 2 }), unevaluatedProperties: tie("schema") },
      { requiredKeys: ["allOf"] },
    ),
    fc.record({ anyOf: fc.array(tie("schema"), { minLength: 1, maxLength: 3 }) }),
    fc.record({ oneOf: fc.array(tie("schema"), { minLength: 1, maxLength: 3 }) }),
    fc.record({ not: tie("schema") }),
    fc.record({ if: tie("schema"), then: tie("schema"), else: tie("schema") }, { requiredKeys: ["if"] }),
    fc.record({
      dependencies: fc.dictionary(
        fc.constantFrom(...NAMES),
        fc.oneof(fc.uniqueArray(fc.constantFrom(...NAMES), { maxLength: 2 }), tie("schema")),
        { maxKeys: 2 },
      ),
    }),
    fc.record(
      {
        dependentRequired: fc.dictionary(
          fc.constantFrom(...NAMES),
          fc.uniqueArray(fc.constantFrom(...NAMES), { maxLength: 2 }),
          { maxKeys: 2 },
        ),
        dependentSchemas: fc.dictionary(fc.constantFrom(...NAMES), tie("schema"), { maxKeys: 2 }),
      },
      { requiredKeys: [] },
    ),
  ),
}))

const rootArb = fc
  .record({ schema: schemaArb, definition: schemaArb })
  .map(({ schema, definition }) =>
    typeof schema === "object" && schema !== null
      ? { ...schema, definitions: { d: definition } }
      : { allOf: [schema], definitions: { d: definition } },
  )

const valueArb = fc.oneof(
  fc.jsonValue({ maxDepth: 3 }),
  fc.dictionary(
    fc.constantFrom(...NAMES, "z"),
    fc.oneof(fc.constantFrom("a", "ab", "2020-01-01", 1, 2.5, -1, null, true, [], {}), fc.jsonValue({ maxDepth: 1 })),
    { maxKeys: 4 },
  ),
  fc.array(fc.constantFrom("a", "ab", 1, 2, 1.5, true, null, { a: 1 }, [1]), { maxLength: 5 }),
)

const norm = (errors: readonly AjvError[] | null | undefined): string =>
  JSON.stringify(
    (errors ?? []).map((e) => ({
      i: e.instancePath,
      s: e.schemaPath,
      k: e.keyword,
      p: e.params,
      m: e.message,
      n: e.propertyName,
    })),
  )

type Ajv = { compile(schema: unknown): ((data: unknown) => boolean) & { errors?: AjvError[] | null } }

const ajvOutcome = (ajv: Ajv, schema: unknown, value: unknown): string => {
  let validate: ReturnType<Ajv["compile"]>
  try {
    validate = ajv.compile(schema)
  } catch (error) {
    return `throws ${(error as Error).constructor.name === "MissingRefError" ? "missing" : (error as Error).message}`
  }
  try {
    return validate(value) ? "valid" : norm(validate.errors)
  } catch (error) {
    return `throws ${(error as Error).message}`
  }
}

const mineOutcome = (
  validator: SchemaValidator,
  schema: unknown,
  value: unknown,
  options: { dialect: DialectName; allErrors: boolean },
): string => {
  const result = validator.check(schema, value, options)
  if (result === null) return "valid"
  if (result === "skip") return "skip"
  if (!Array.isArray(result)) return `throws ${result.missing ? "missing" : result.message}`
  return norm(result)
}

describe("generated schemas against Ajv and Spectral's schema function", () => {
  beforeAll(async () => {
    expect(await loadFallback()).toBe(true)
  })

  it("matches Ajv's verdicts, errors and compile errors", () => {
    let checks = 0
    fc.assert(
      fc.property(
        rootArb,
        fc.array(valueArb, { minLength: 1, maxLength: 4 }),
        fc.constantFrom(...DIALECTS),
        fc.boolean(),
        (schema, values, dialect, allErrors) => {
          const ajv = ajvFor(dialect, allErrors)
          const validator = new SchemaValidator()
          for (const value of values) {
            checks++
            const expected = ajvOutcome(ajv, schema, value)
            expect(mineOutcome(validator, schema, value, { dialect, allErrors })).toBe(expected)
            // After a compile error other than the meta-schema check, Ajv's later compiles of the same object reuse
            // half-built functions of recursive schemas; Spectral would retry the same way, fast-lint repeats the error.
            if (expected.startsWith("throws") && !expected.startsWith("throws schema is invalid")) break
          }
        },
      ),
      { numRuns: RUNS, seed: 20261203 },
    )
    console.log(`generated differential (Ajv): ${checks} checks`)
  })

  it("matches the results of Spectral's schema function", () => {
    let checks = 0
    fc.assert(
      fc.property(
        rootArb,
        valueArb,
        fc.constantFrom(...DIALECTS),
        fc.boolean(),
        (schema, value, dialect, allErrors) => {
          const path = ["paths", "/a", "get"]
          const context = { path, documentInventory: {}, document: {}, rule: { resolved: true } }
          const expected = spectralSchema(value, { schema, dialect, allErrors }, context) ?? []
          const actual = new SchemaValidator().results(value, path, { schema, dialect, allErrors, resolved: true })
          checks++
          expect(JSON.stringify(actual)).toBe(JSON.stringify(expected))
        },
      ),
      { numRuns: RUNS, seed: 20261204 },
    )
    console.log(`generated differential (Spectral schema function): ${checks} checks`)
  })
})
