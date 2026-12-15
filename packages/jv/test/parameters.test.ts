// The core parameters of both validators: each group against a plain Ajv (the oracle) where Ajv has the behaviour,
// combinations no vendor ships, the presets as snapshots, and resolution determinism.

import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import {
  DocumentValidator,
  presets,
  SchemaValidator,
  type CheckResult,
  type CoreParameters,
  type DialectName,
  type DocumentValidatorOptions,
} from "../src/index.ts"
import { DOCUMENT_DEFAULTS, resolveCore, SCHEMA_DEFAULTS } from "../src/parameters.ts"
import { ajvOutcome, mineOutcome } from "./oracle.ts"

const require = createRequire(import.meta.url)
const AjvBase = require("ajv").default
const Ajv2019 = require("ajv/dist/2019").default
const Ajv2020 = require("ajv/dist/2020").default
const AjvDraft4 = require("ajv-draft-04")
const addFormats = require("ajv-formats")

type Dialect = Exclude<DialectName, "auto" | "draft6">

const CLASSES: Readonly<Record<Dialect, unknown>> = {
  draft4: AjvDraft4,
  draft7: AjvBase,
  "draft2019-09": Ajv2019,
  "draft2020-12": Ajv2020,
}

/** A plain Ajv 8 instance with ajv-formats: what `presets.ajv` reproduces. */
const plainAjv = (dialect: Dialect, allErrors: boolean): Parameters<typeof ajvOutcome>[0] => {
  const Ajv = CLASSES[dialect] as new (options: object) => Parameters<typeof ajvOutcome>[0]
  const ajv = new Ajv({ allErrors, strict: false, allowUnionTypes: true, logger: false })
  addFormats(ajv)
  return ajv
}

/** Ajv's and jv's outcomes of the same sequence of checks (one instance each, so caches matter). */
const sequences = (
  options: CoreParameters,
  dialect: Dialect,
  checks: readonly (readonly [unknown, unknown])[],
): { expected: string[]; actual: string[] } => {
  const expected: string[] = []
  const actual: string[] = []
  for (const allErrors of [false, true]) {
    const ajv = plainAjv(dialect, allErrors)
    const validator = new SchemaValidator(options)
    for (const [schema, value] of checks) {
      expected.push(ajvOutcome(ajv, schema, value))
      actual.push(mineOutcome(validator, schema, value, { dialect, allErrors }))
    }
  }
  return { expected, actual }
}

const expectAjv = (dialect: Dialect, checks: readonly (readonly [unknown, unknown])[]): void => {
  const { expected, actual } = sequences(presets.ajv, dialect, checks)
  expect(actual).toEqual(expected)
}

const DIALECTS: readonly Dialect[] = ["draft4", "draft7", "draft2019-09", "draft2020-12"]

describe("presets.ajv against a plain Ajv", () => {
  it.each(DIALECTS)("accepts boolean schemas and rejects other non-objects (%s)", (dialect) => {
    expectAjv(dialect, [
      [true, 1],
      [false, 1],
      [false, 2],
      [true, "x"],
      [5, 1],
      ["schema", 1],
    ])
  })

  it.each(DIALECTS)("rejects a second object with a known $id once, then validates it (%s)", (dialect) => {
    const idKey = dialect === "draft4" ? "id" : "$id"
    const first = { [idKey]: "https://example.com/a", type: "string" }
    const second = { [idKey]: "https://example.com/a", type: "number" }
    const local = { [idKey]: "#local", type: "number" }
    const other = { [idKey]: "#local", type: "string" }
    expectAjv(dialect, [
      [first, 1],
      [second, 1],
      [second, "x"],
      [first, "x"],
      [local, "x"],
      [other, 1],
    ])
  })

  it.each(DIALECTS)("checks a schema against its meta-schema on its first compile only (%s)", (dialect) => {
    const invalid = { type: 5 }
    expectAjv(dialect, [
      [invalid, 1],
      [invalid, 1],
      [{ minLength: -1 }, 1],
    ])
  })

  it("knows only its own meta-schema, as a plain Ajv instance", () => {
    const draft6 = { $schema: "http://json-schema.org/draft-06/schema#", type: "string" }
    const draft4 = { $schema: "http://json-schema.org/draft-04/schema#", type: "string" }
    expectAjv("draft7", [
      [draft6, 1],
      [draft4, 1],
    ])
    expectAjv("draft2020-12", [[{ $schema: "http://json-schema.org/draft-07/schema#" }, 1]])
  })

  it("compiles patterns with the u flag", () => {
    expectAjv("draft2020-12", [
      [{ pattern: "^\\p{L}+$" }, "abc"],
      [{ pattern: "^\\p{L}+$" }, "1"],
      [{ patternProperties: { "^\\p{Lu}": { type: "number" } } }, { A: "x", b: "x" }],
    ])
  })

  it("does not treat errorMessage as a keyword", () => {
    expectAjv("draft7", [[{ type: "string", errorMessage: "a string" }, 1]])
  })

  it("applies $ref siblings and reports missing references", () => {
    const schema = { $defs: { a: { type: "string" } }, $ref: "#/$defs/a", minLength: 3 }
    expectAjv("draft2020-12", [
      [schema, "ab"],
      [schema, 1],
      [{ $ref: "#/$defs/missing" }, 1],
    ])
  })
})

describe("standalone parameters", () => {
  it("defaults to Spectral's schema cache for non-object and boolean schemas", () => {
    const validator = new SchemaValidator()
    expect(validator.check(true, 1)).toEqual({ missing: false, message: "Invalid value used as weak map key" })
    expect(validator.check(5, 1)).toEqual({ missing: false, message: "Invalid value used as weak map key" })
  })

  it("caches boolean schemas per slot with acceptBooleanRoot", () => {
    const validator = new SchemaValidator({ acceptBooleanRoot: true })
    expect(validator.prepare(false)).toBe(validator.prepare(false))
    expect(validator.prepare(false)).not.toBe(validator.prepare(true))
    expect(validator.prepare(false, { allErrors: true })).not.toBe(validator.prepare(false))
  })

  it("defaults to reusing the first schema of an $id, as Spectral does", () => {
    const validator = new SchemaValidator()
    expect(validator.check({ $id: "https://example.com/a", type: "string" }, 1)).not.toBeNull()
    expect(validator.check({ $id: "https://example.com/a", type: "number" }, 1)).not.toBeNull()
  })

  it("rejects an $id of an added schema with duplicateIdError", () => {
    const schemas = { "https://example.com/k": { $id: "https://example.com/own", type: "string" } }
    const validator = new SchemaValidator({ duplicateIdError: true, schemas })
    expect(validator.knows("https://example.com/k")).toBe(true)
    expect(validator.knows("https://example.com/own")).toBe(true)
    expect(validator.knows("https://example.com/other")).toBe(false)
    expect(validator.check({ $id: "https://example.com/own" }, 1)).toEqual({
      missing: false,
      message: 'schema with key or id "https://example.com/own" already exists',
    })
    expect(validator.check({ $id: "https://example.com/new" }, 1)).toBeNull()
  })

  it("checks the meta-schema on every check, or never", () => {
    const invalid = { minLength: -1 }
    const every = new SchemaValidator({ metaValidation: "every" })
    expect(every.check(invalid, 1)).toEqual(every.check(invalid, 1))
    expect(every.check(invalid, 1)).not.toBeNull()
    const off = new SchemaValidator({ metaValidation: "off" })
    expect(off.check({ minLength: -1 }, 1)).toBeNull()
    const first = new SchemaValidator()
    expect(first.check(invalid, 1)).not.toBeNull()
    expect(first.check(invalid, 1)).toBeNull()
  })

  it("drops $ref siblings", () => {
    const schema = { $defs: { a: { type: "string" } }, $ref: "#/$defs/a", minLength: 3 }
    const options = { dialect: "draft2020-12" } as const
    expect(new SchemaValidator().check(schema, "ab", options)).not.toBeNull()
    expect(new SchemaValidator({ refSiblings: "drop" }).check(schema, "ab", options)).toBeNull()
  })

  it("reads own members only", () => {
    const inherited = Object.create({ a: 1 }) as object
    const schema = { required: ["a"] }
    expect(new SchemaValidator().check(schema, inherited)).toBeNull()
    expect(new SchemaValidator({ ownPropertiesOnly: true }).check(schema, inherited)).not.toBeNull()
    expect(new SchemaValidator({ ownPropertiesOnly: true }).check({ required: ["toString"] }, {})).not.toBeNull()
    expect(new SchemaValidator().check({ required: ["toString"] }, {})).toBeNull()
  })

  it("stops at maxDepth", () => {
    const schema = { properties: { a: { properties: { a: { properties: { a: { type: "string" } } } } } } }
    const value = { a: { a: { a: 1 } } }
    expect(new SchemaValidator().check(schema, value)).not.toBeNull()
    expect(
      mineOutcome(new SchemaValidator({ maxDepth: 2 }), schema, value, { dialect: "draft7", allErrors: false }),
    ).toBe("throws Maximum call stack size exceeded")
  })

  it("reports or ignores a missing reference in results", () => {
    const schema = { $ref: "#/definitions/missing" }
    expect(new SchemaValidator().results(1, ["x"], { schema })).toHaveLength(1)
    expect(new SchemaValidator({ missingRefs: "ignore" }).results(1, ["x"], { schema })).toEqual([])
    expect(new SchemaValidator().results(1, ["x"], { schema, missingRefs: "ignore" })).toEqual([])
  })

  it("rewrites nullable type errors with nullableMessage", () => {
    const schema = { type: "string", nullable: true }
    const plain = new SchemaValidator().check(schema, 1)
    const rewritten = new SchemaValidator({ nullableMessage: true }).check(schema, 1)
    expect(JSON.stringify(plain)).not.toContain(",null")
    expect(JSON.stringify(rewritten)).toContain(",null")
  })

  it("uses defaultDialect when neither the check nor $schema names one", () => {
    const schema = { prefixItems: [{ type: "string" }] }
    expect(new SchemaValidator().check(schema, [1])).toBeNull()
    expect(new SchemaValidator({ defaultDialect: "draft2020-12" }).check(schema, [1])).not.toBeNull()
  })

  it("combines parameters no engine ships", () => {
    const validator = new SchemaValidator({
      acceptBooleanRoot: true,
      refSiblings: "drop",
      ownPropertiesOnly: true,
      metaValidation: "every",
      multipleOfPrecision: 2,
    })
    expect(validator.check(true, 1)).toBeNull()
    expect(validator.check({ multipleOf: 0.1 }, 0.30001)).toBeNull()
    expect(validator.check({ required: ["a"] }, Object.create({ a: 1 }))).not.toBeNull()
    const invalid = { minLength: -1 }
    expect(validator.check(invalid, 1)).not.toBeNull()
    expect(validator.check(invalid, 1)).toEqual(validator.check(invalid, 1))
  })
})

describe("document parameters", () => {
  const document = { schemas: { a: { type: "string", minLength: -1 }, b: { required: ["a"] } } }
  const checkAt = (options: DocumentValidatorOptions, pointer: string, value: unknown): CheckResult => {
    const validator = new DocumentValidator(document, { dialect: "draft7", ...options })
    const node = validator.nodeAt(pointer)
    if (node === undefined) throw new Error(pointer)
    return validator.check(node, value)
  }
  const twice = (options: DocumentValidatorOptions): CheckResult[] => {
    const validator = new DocumentValidator(document, { dialect: "draft7", ...options })
    const node = validator.nodeAt("/schemas/a")
    if (node === undefined) throw new Error("/schemas/a")
    return [validator.check(node, "x"), validator.check(node, "x")]
  }

  it("checks the meta-schema of each schema once with metaValidation first", () => {
    const [every1, every2] = twice({})
    expect(every1).not.toBeNull()
    expect(every2).toEqual(every1)
    const [first1, first2] = twice({ metaValidation: "first" })
    expect(first1).toEqual(every1)
    expect(first2).toBeNull()
    expect(twice({ metaValidation: "off" })).toEqual([null, null])
  })

  it("reads own members only", () => {
    expect(checkAt({ ownPropertiesOnly: true }, "/schemas/b", Object.create({ a: 1 }))).not.toBeNull()
    expect(checkAt({}, "/schemas/b", Object.create({ a: 1 }))).toBeNull()
  })

  it("refuses an overlay with a meta-schema check or nullable messages", () => {
    expect(() => new DocumentValidator(document, { dialect: "draft7", overlay: new Map() })).toThrow(
      'a document overlay needs metaValidation: "off" and no nullableMessage',
    )
  })
})

/** Options as a JavaScript caller may write them: an `undefined` member. */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a JavaScript caller's options
const loose = (options: object): CoreParameters => options

describe("presets", () => {
  it("are frozen and match their snapshots", () => {
    expect(Object.isFrozen(presets)).toBe(true)
    expect(Object.isFrozen(presets.ajv)).toBe(true)
    expect(presets).toMatchSnapshot()
  })

  it("resolve deterministically, undefined members counting as absent", () => {
    expect(resolveCore({}, SCHEMA_DEFAULTS)).toEqual(SCHEMA_DEFAULTS)
    expect(resolveCore(loose({ cycles: undefined }), DOCUMENT_DEFAULTS)).toEqual(DOCUMENT_DEFAULTS)
    expect(JSON.stringify(resolveCore(presets.ajv, SCHEMA_DEFAULTS))).toBe(
      JSON.stringify(resolveCore({ ...presets.ajv }, SCHEMA_DEFAULTS)),
    )
    expect(resolveCore(presets.spectral, SCHEMA_DEFAULTS)).toEqual(SCHEMA_DEFAULTS)
  })
})

describe("standalone parameters with added schemas", () => {
  it("knows the draft-04 id of an added schema and reads present own members", () => {
    const validator = new SchemaValidator({
      schemas: { k: { id: "https://example.com/d4" }, b: true },
      ownPropertiesOnly: true,
    })
    expect(validator.knows("https://example.com/d4")).toBe(true)
    expect(validator.knows("b")).toBe(true)
    expect(validator.check({ required: ["a"], properties: { a: { type: "number" } } }, { a: 1 })).toBeNull()
  })
})
