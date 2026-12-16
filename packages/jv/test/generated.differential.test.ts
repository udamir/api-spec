// oxlint-disable unicorn/no-thenable -- JSON Schema has a "then" keyword
// Differential test on generated schemas and values (fast-check): the standalone validator must return Ajv's
// verdict, error objects and compile errors (Spectral's Ajv instances), and Spectral's `schema` function results.

import { createRequire } from "node:module"
import * as fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { DocumentValidator, SchemaValidator, type ValidationError, type DialectName } from "../src/index.ts"
import { standardDraft04 } from "./oracle.ts"

// Objects as JSON parsers make them: plain prototypes only (fast-check 4 yields null-prototype objects otherwise).
const dict = <T>(
  keys: fc.Arbitrary<string>,
  values: fc.Arbitrary<T>,
  constraints: fc.DictionaryConstraints = {},
): fc.Arbitrary<Record<string, T>> => fc.dictionary(keys, values, { ...constraints, noNullPrototype: true })

const require = createRequire(import.meta.url)
const AjvBase = require("ajv").default
const Ajv2019 = require("ajv/dist/2019").default
const Ajv2020 = require("ajv/dist/2020").default
const AjvDraft4 = require("ajv-draft-04")
const addFormats = require("ajv-formats")
const ajvErrors = require("ajv-errors")
const spectralSchema = require("@stoplight/spectral-functions").schema

const DIALECTS: readonly DialectName[] = ["draft4", "draft7", "draft2019-09", "draft2020-12"]
const RUNS = Number(process.env["ASPEC_LINT_RUNS"] ?? (process.env["ASPEC_LINT_FULL"] === "1" ? 20000 : 1500))

/** Spectral's Ajv instance for a dialect (spectral-functions src/schema/ajv.ts). */
const ajvFor = (dialect: DialectName, allErrors: boolean, validateFormats = true) => {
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
    validateFormats,
  })
  addFormats(ajv)
  if (allErrors) ajvErrors(ajv)
  if (Ajv === AjvBase) {
    standardDraft04(ajv)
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
        properties: dict(fc.constantFrom(...NAMES), tie("schema"), { maxKeys: 3 }),
        additionalProperties: tie("schema"),
        type: fc.constant("object"),
      },
      { requiredKeys: ["properties"] },
    ),
    fc.record(
      {
        patternProperties: dict(fc.constantFrom("^a", "y$", "^i"), tie("schema"), { maxKeys: 2 }),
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
      dependencies: dict(
        fc.constantFrom(...NAMES),
        fc.oneof(fc.uniqueArray(fc.constantFrom(...NAMES), { maxLength: 2 }), tie("schema")),
        { maxKeys: 2 },
      ),
    }),
    fc.record(
      {
        dependentRequired: dict(
          fc.constantFrom(...NAMES),
          fc.uniqueArray(fc.constantFrom(...NAMES), { maxLength: 2 }),
          { maxKeys: 2 },
        ),
        dependentSchemas: dict(fc.constantFrom(...NAMES), tie("schema"), { maxKeys: 2 }),
      },
      { requiredKeys: [] },
    ),
  ),
}))

/** Plain messages and ajv-errors templates: absolute, relative and key pointers, invalid and out-of-range ones. */
const MESSAGES = [
  "m1",
  "m2",
  "${0}",
  "at ${0#}: ${0} (root ${/a})",
  "${1}${/}",
  "${1#} and ${/x-y/0}",
  "${2/a} ${0/a}",
  "${bad}",
  "${/a~2}",
  'quote " and \u2028 ${0}',
]
const errorMessageArb = fc.oneof(
  fc.constantFrom(...MESSAGES, ""),
  dict(
    fc.constantFrom("_", "type", "required", "minimum", "enum", "additionalProperties", "anyOf", "pattern", "minItems"),
    fc.constantFrom(...MESSAGES),
    { maxKeys: 3 },
  ),
  fc.record(
    {
      properties: dict(fc.constantFrom(...NAMES, "0", "null"), fc.constantFrom(...MESSAGES), { maxKeys: 3 }),
      items: fc.array(fc.constantFrom(...MESSAGES), { maxLength: 3 }),
      required: fc.oneof(
        fc.constantFrom(...MESSAGES),
        dict(fc.constantFrom(...NAMES), fc.constantFrom(...MESSAGES), { maxKeys: 2 }),
      ),
      dependencies: dict(fc.constantFrom(...NAMES), fc.constantFrom(...MESSAGES), { maxKeys: 2 }),
      type: fc.constantFrom(...MESSAGES),
      _: fc.constantFrom(...MESSAGES),
    },
    { requiredKeys: [] },
  ),
  // Values ajv-errors' meta-schema rejects (Ajv reports them as compile errors).
  fc.constantFrom(1, { properties: "x" }, { items: [1] }, { minimum: {} }),
)

/** Schemas with ajv-errors' `errorMessage` at any level. */
const { emSchema: emSchemaArb } = fc.letrec((tie) => ({
  emSchema: fc.oneof({ depthSize: "small" }, leaf, tie("withMessage"), tie("withMessage"), tie("emApplicator")),
  withMessage: fc
    .tuple(fc.oneof(leaf, tie("emApplicator")), errorMessageArb)
    .map(([schema, errorMessage]) =>
      typeof schema === "object" && schema !== null ? { ...schema, errorMessage } : { allOf: [schema], errorMessage },
    ),
  emApplicator: fc.oneof(
    fc.record(
      {
        properties: dict(fc.constantFrom(...NAMES, "0", "null"), tie("emSchema"), { maxKeys: 3 }),
        additionalProperties: tie("emSchema"),
        required: fc.uniqueArray(fc.constantFrom(...NAMES), { maxLength: 2 }),
        type: fc.constant("object"),
      },
      { requiredKeys: ["properties"] },
    ),
    fc.record(
      { items: fc.oneof(tie("emSchema"), fc.array(tie("emSchema"), { maxLength: 2 })), contains: tie("emSchema") },
      { requiredKeys: [] },
    ),
    fc.record({ anyOf: fc.array(tie("emSchema"), { minLength: 1, maxLength: 3 }) }),
    fc.record({ oneOf: fc.array(tie("emSchema"), { minLength: 1, maxLength: 2 }) }),
    fc.record({ allOf: fc.array(tie("emSchema"), { minLength: 1, maxLength: 2 }) }),
    fc.record({ not: tie("emSchema") }),
    fc.record({ if: tie("emSchema"), then: tie("emSchema"), else: tie("emSchema") }, { requiredKeys: ["if"] }),
    fc.record({ propertyNames: tie("emSchema"), minProperties: fc.nat(2) }, { requiredKeys: [] }),
    fc.record({
      dependencies: dict(
        fc.constantFrom(...NAMES),
        fc.oneof(fc.uniqueArray(fc.constantFrom(...NAMES), { maxLength: 2 }), tie("emSchema")),
        { maxKeys: 2 },
      ),
    }),
    fc.record({ $ref: fc.constant("#/definitions/d"), errorMessage: errorMessageArb }),
  ),
}))

const emRootArb = fc
  .record({ schema: emSchemaArb, definition: emSchemaArb, errorMessage: fc.option(errorMessageArb) })
  .map(({ schema, definition, errorMessage }) => {
    const root = typeof schema === "object" && schema !== null ? { ...schema } : { allOf: [schema] }
    return errorMessage === null
      ? { ...root, definitions: { d: definition } }
      : { ...root, errorMessage, definitions: { d: definition } }
  })

/** Schemas whose evaluated properties Ajv merges at run time (replayed by eval-props.ts). */
const PROPS = ["a", "b", "c", "x-y"]
const { evSchema: evSchemaArb } = fc.letrec((tie) => ({
  evSchema: fc.oneof(
    { depthSize: "small" },
    fc.constantFrom({}, true, false, { type: "object" }, { required: ["a"] }, { minProperties: 2 }),
    fc.constantFrom({ $ref: "#/$defs/d" }, { $ref: "#/$defs/e" }, { $ref: "#" }, { $dynamicRef: "#meta" }),
    tie("evApplicator"),
    tie("evApplicator"),
    tie("evItems"),
  ),
  evItems: fc.record(
    {
      prefixItems: fc.array(tie("evSchema"), { maxLength: 2 }),
      items: fc.oneof(tie("evSchema"), fc.array(tie("evSchema"), { maxLength: 2 })),
      additionalItems: tie("evSchema"),
      contains: tie("evSchema"),
      minContains: fc.constantFrom(0, 1, 2),
      anyOf: fc.array(tie("evSchema"), { minLength: 1, maxLength: 2 }),
      oneOf: fc.array(tie("evSchema"), { minLength: 1, maxLength: 2 }),
      if: tie("evSchema"),
      then: tie("evSchema"),
      $ref: fc.constantFrom("#/$defs/d", "#/$defs/e", "#"),
      unevaluatedItems: fc.oneof(fc.constant(false), tie("evSchema")),
    },
    { requiredKeys: [] },
  ),
  evApplicator: fc.record(
    {
      properties: dict(fc.constantFrom(...PROPS), tie("evSchema"), { maxKeys: 2 }),
      patternProperties: dict(fc.constantFrom("^a", "^x-", "c$"), tie("evSchema"), { maxKeys: 2 }),
      additionalProperties: tie("evSchema"),
      anyOf: fc.array(tie("evSchema"), { minLength: 1, maxLength: 3 }),
      oneOf: fc.array(tie("evSchema"), { minLength: 1, maxLength: 3 }),
      allOf: fc.array(tie("evSchema"), { minLength: 1, maxLength: 2 }),
      if: tie("evSchema"),
      then: tie("evSchema"),
      else: tie("evSchema"),
      not: tie("evSchema"),
      dependentSchemas: dict(fc.constantFrom(...PROPS), tie("evSchema"), { maxKeys: 2 }),
      items: tie("evSchema"),
      $ref: fc.constantFrom("#/$defs/d", "#/$defs/e", "#"),
      unevaluatedProperties: fc.oneof(fc.constant(false), tie("evSchema")),
      required: fc.constantFrom(["a"], ["b"]),
      errorMessage: fc.constantFrom("m1", { properties: { a: "m2" } }),
    },
    { requiredKeys: [] },
  ),
}))

const evRootArb = fc
  .record({
    schema: evSchemaArb,
    d: evSchemaArb,
    e: evSchemaArb,
    unevaluated: fc.oneof(fc.constant(false), fc.constant({ type: "string" }), evSchemaArb),
    unevaluatedItems: fc.option(fc.oneof(fc.constant(false), fc.constant({ type: "string" }), evSchemaArb)),
    anchor: fc.boolean(),
  })
  .map(({ schema, d, e, unevaluated, unevaluatedItems, anchor }) => ({
    ...(typeof schema === "object" ? schema : { allOf: [schema] }),
    ...(anchor ? { $dynamicAnchor: "meta" } : {}),
    ...(unevaluatedItems === null ? {} : { unevaluatedItems }),
    unevaluatedProperties: unevaluated,
    $defs: { d, e: typeof e === "object" ? { ...e, $dynamicAnchor: "meta" } : e },
  }))

const evValueArb = fc.oneof(
  dict(
    fc.constantFrom(...PROPS, "z"),
    fc.oneof(
      fc.constantFrom("a", 1, null, true),
      dict(fc.constantFrom(...PROPS, "z"), fc.constantFrom("a", 1, {}), { maxKeys: 3 }),
    ),
    { maxKeys: 4 },
  ),
  fc.array(dict(fc.constantFrom(...PROPS), fc.constantFrom("a", 1, {}), { maxKeys: 3 }), { maxLength: 3 }),
  fc.array(
    fc.oneof(
      fc.constantFrom("a", 1, null, [], [1, "a"]),
      dict(fc.constantFrom(...PROPS), fc.constantFrom("a", 1), { maxKeys: 2 }),
    ),
    { maxLength: 4 },
  ),
)

const rootArb = fc
  .record({ schema: schemaArb, definition: schemaArb })
  .map(({ schema, definition }) =>
    typeof schema === "object" && schema !== null
      ? { ...schema, definitions: { d: definition } }
      : { allOf: [schema], definitions: { d: definition } },
  )

const valueArb = fc.oneof(
  fc.jsonValue({ maxDepth: 3 }),
  dict(
    fc.constantFrom(...NAMES, "z"),
    fc.oneof(fc.constantFrom("a", "ab", "2020-01-01", 1, 2.5, -1, null, true, [], {}), fc.jsonValue({ maxDepth: 1 })),
    { maxKeys: 4 },
  ),
  fc.array(fc.constantFrom("a", "ab", 1, 2, 1.5, true, null, { a: 1 }, [1]), { maxLength: 5 }),
)

const norm = (errors: readonly ValidationError[] | null | undefined): string =>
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

type Ajv = { compile(schema: unknown): ((data: unknown) => boolean) & { errors?: ValidationError[] | null } }

/**
 * Ajv's code generation produces code it cannot run in rare cases: an ajv-errors template under an object key that
 * is not a JavaScript identifier (a SyntaxError when Ajv compiles), a data variable that Ajv's optimizer inlined
 * because only a template's code reads it, or an evaluated-properties variable read where Ajv never declared it
 * (a ReferenceError at run time, `data0`/`props0 is not defined`). jv gives a result instead (D-50).
 */
const AJV_INVALID_CODE = "throws (Ajv generated invalid code)"

const ajvOutcome = (ajv: Ajv, schema: unknown, value: unknown): string => {
  let validate: ReturnType<Ajv["compile"]>
  try {
    validate = ajv.compile(schema)
  } catch (error) {
    if (error instanceof SyntaxError && !error.message.startsWith("Invalid regular expression")) return AJV_INVALID_CODE
    return `throws ${(error as Error).constructor.name === "MissingRefError" ? "missing" : (error as Error).message}`
  }
  try {
    return validate(value) ? "valid" : norm(validate.errors)
  } catch (error) {
    if (error instanceof ReferenceError) return AJV_INVALID_CODE
    return `throws ${(error as Error).message}`
  }
}

const mineOutcome = (
  validator: SchemaValidator,
  schema: unknown,
  value: unknown,
  options: { dialect: DialectName; allErrors: boolean },
): string => {
  let result: ReturnType<SchemaValidator["check"]>
  try {
    result = validator.check(schema, value, options)
  } catch (error) {
    return `throws ${(error as Error).message}`
  }
  if (result === null) return "valid"
  if (result === "skip") return "skip"
  if (!Array.isArray(result)) return `throws ${result.missing ? "missing" : result.message}`
  return norm(result)
}

/** A plain Ajv (no ajv-formats, no ajv-errors) with the CLI's settings: no meta-schema or format checks, `u` flag. */
const plainAjvFor = (dialect: DialectName, allErrors: boolean) => {
  const Ajv =
    dialect === "draft4"
      ? AjvDraft4
      : dialect === "draft2019-09"
        ? Ajv2019
        : dialect === "draft2020-12"
          ? Ajv2020
          : AjvBase
  return new Ajv({ allErrors, strict: false, logger: false, validateSchema: false, validateFormats: false })
}

const PLAIN_DOCUMENT = {
  metaValidation: "off",
  ignoreFormats: true,
  cycles: "follow",
  refSiblings: "apply",
  unicodeRegExp: true,
  ignoreErrorMessage: true,
} as const

/** Generated schemas (with and without `errorMessage`) as whole documents, with `$ref` siblings and Unicode patterns. */
const plainDocArb = fc
  .record({
    schema: fc.oneof(rootArb, emRootArb),
    ref: fc.constantFrom(undefined, "#/definitions/d", "#/definitions/missing"),
    pattern: fc.constantFrom(undefined, "^\\p{Lu}+$", "^\\-a$", "\\p{L}", "^[À-ÿ]$"),
  })
  .map(({ schema, ref, pattern }): Record<string, unknown> => ({
    ...schema,
    ...(ref === undefined ? {} : { $ref: ref }),
    ...(pattern === undefined ? {} : { pattern }),
  }))

/** Ajv's outcome without schema paths: the wrapper `{ $ref: "doc#" }` starts them at `doc#`. */
const withoutSchemaPaths = (outcome: string): string => outcome.replaceAll(/"s":"(?:[^"\\]|\\.)*",/g, "")

const documentOutcome = (
  validator: DocumentValidator,
  node: ReturnType<DocumentValidator["nodeAt"]>,
  value: unknown,
  allErrors: boolean,
): string => {
  if (node === undefined) return "no node"
  const result = validator.check(node, value, { allErrors })
  if (result === null) return "valid"
  if (result === "skip") return "throws missing"
  if (!Array.isArray(result)) return `throws ${result.missing ? "missing" : result.message}`
  return withoutSchemaPaths(norm(result))
}

// 20,000 runs take 40–95 s per test alone, past the global 120 s under a full parallel run
const TIMEOUT = RUNS > 1500 ? 900_000 : 120_000

describe("generated schemas against Ajv and Spectral's schema function", { timeout: TIMEOUT }, () => {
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
            // half-built functions of recursive schemas; Spectral would retry the same way, jv repeats the error.
            if (expected.startsWith("throws") && !expected.startsWith("throws schema is invalid")) break
          }
        },
      ),
      { numRuns: RUNS, seed: 20261203 },
    )
    console.log(`generated differential (Ajv): ${checks} checks`)
  })

  it("matches Ajv with validateFormats: false (ignoreFormats)", () => {
    let checks = 0
    let formatted = 0
    fc.assert(
      fc.property(
        rootArb,
        fc.array(valueArb, { minLength: 1, maxLength: 4 }),
        fc.constantFrom(...DIALECTS),
        fc.boolean(),
        (schema, values, dialect, allErrors) => {
          const ajv = ajvFor(dialect, allErrors, false)
          const validator = new SchemaValidator({ ignoreFormats: true })
          if (JSON.stringify(schema).includes('"format"')) formatted++
          for (const value of values) {
            checks++
            const expected = ajvOutcome(ajv, schema, value)
            if (expected.startsWith("throws Maximum call stack")) break
            expect(expected).not.toContain('"k":"format"')
            expect(mineOutcome(validator, schema, value, { dialect, allErrors })).toBe(expected)
            if (expected.startsWith("throws") && !expected.startsWith("throws schema is invalid")) break
          }
        },
      ),
      { numRuns: RUNS, seed: 20261213 },
    )
    console.log(`generated differential (validateFormats: false): ${checks} checks, ${formatted} schemas with format`)
  })

  it("matches a plain Ajv on one document (refSiblings, unicodeRegExp, ignoreErrorMessage, ignoreFormats)", () => {
    let checks = 0
    let siblings = 0
    fc.assert(
      fc.property(
        plainDocArb,
        fc.array(valueArb, { minLength: 1, maxLength: 4 }),
        fc.constantFrom<Exclude<DialectName, "auto">>("draft4", "draft7", "draft2019-09", "draft2020-12"),
        fc.boolean(),
        (document, values, dialect, allErrors) => {
          const ajv = plainAjvFor(dialect, allErrors)
          ajv.addSchema(structuredClone(document), "doc")
          const validator = new DocumentValidator(document, { ...PLAIN_DOCUMENT, dialect })
          const node = validator.nodeAt("")
          if (typeof document["$ref"] === "string") siblings++
          for (const value of values) {
            checks++
            const expected = withoutSchemaPaths(ajvOutcome(ajv, { $ref: "doc#" }, value))
            if (expected.startsWith("throws Maximum call stack") || expected === AJV_INVALID_CODE) break
            expect(documentOutcome(validator, node, value, allErrors)).toBe(expected)
            if (expected.startsWith("throws")) break
          }
        },
      ),
      { numRuns: RUNS, seed: 20261214 },
    )
    console.log(
      `generated differential (plain Ajv document): ${checks} checks, ${siblings} documents with $ref siblings`,
    )
  })

  it("matches Ajv with ajv-errors' errorMessage (allErrors)", () => {
    let checks = 0
    let messages = 0
    let crashes = 0
    fc.assert(
      fc.property(
        emRootArb,
        fc.array(valueArb, { minLength: 1, maxLength: 4 }),
        fc.constantFrom(...DIALECTS),
        (schema, values, dialect) => {
          const ajv = ajvFor(dialect, true)
          const validator = new SchemaValidator()
          for (const value of values) {
            checks++
            const expected = ajvOutcome(ajv, schema, value)
            // Endless recursion (`not: { $ref }` inside its own target): where the stack runs out depends on the runner.
            if (expected.startsWith("throws Maximum call stack")) break
            if (expected === AJV_INVALID_CODE) {
              crashes++
              break
            }
            if (expected.includes('"k":"errorMessage"')) messages++
            expect(mineOutcome(validator, schema, value, { dialect, allErrors: true })).toBe(expected)
            if (expected.startsWith("throws") && !expected.startsWith("throws schema is invalid")) break
          }
        },
      ),
      { numRuns: RUNS, seed: 20261205 },
    )
    console.log(
      `generated differential (errorMessage): ${checks} checks, ${messages} with errorMessage errors, ${crashes} where Ajv's generated code fails`,
    )
  })

  it("matches Ajv where it merges evaluated properties and items at run time (2019-09, 2020-12)", () => {
    let checks = 0
    let unevaluated = 0
    let crashes = 0
    fc.assert(
      fc.property(
        evRootArb,
        fc.array(evValueArb, { minLength: 1, maxLength: 4 }),
        fc.constantFrom<DialectName>("draft2019-09", "draft2020-12"),
        fc.boolean(),
        (schema, values, dialect, allErrors) => {
          const ajv = ajvFor(dialect, allErrors)
          const validator = new SchemaValidator()
          for (const value of values) {
            checks++
            const expected = ajvOutcome(ajv, schema, value)
            if (expected.startsWith("throws Maximum call stack")) break
            if (expected === AJV_INVALID_CODE) {
              crashes++
              break
            }
            if (/"k":"unevaluated(?:Properties|Items)"/.test(expected)) unevaluated++
            expect(mineOutcome(validator, schema, value, { dialect, allErrors })).toBe(expected)
            if (expected.startsWith("throws") && !expected.startsWith("throws schema is invalid")) break
          }
        },
      ),
      { numRuns: Math.ceil(RUNS / 10), seed: 20261206 },
    )
    console.log(
      `generated differential (run-time evaluated properties and items): ${checks} checks, ${unevaluated} with errors, ${crashes} where Ajv's generated code fails`,
    )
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
          // Endless recursion in Ajv (a `$ref` to itself): where the stack runs out depends on the runner.
          if (JSON.stringify(expected).includes('"message":"Maximum call stack')) return
          const actual = new SchemaValidator().results(value, path, {
            schema,
            dialect,
            allErrors,
            missingRefs: "ignore",
          })
          checks++
          expect(JSON.stringify(actual)).toBe(JSON.stringify(expected))
        },
      ),
      { numRuns: RUNS, seed: 20261204 },
    )
    console.log(`generated differential (Spectral schema function): ${checks} checks`)
  })
})
