import { expectParity, spectralAjv } from "../test/oracle.ts"
// SchemaValidator with the semantics of Spectral's `schema` function, differential against Spectral itself: its
// `schema` function (results) and its Ajv instances (`createAjvInstances`, for Ajv's raw outcome), one Spectral
// document inventory per SchemaValidator. Options Spectral does not have (`schemas`, `unicodeRegExp`) are checked
// against Ajv configured as Spectral configures it, with the schemas added by key.

import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import type { Segment } from "@fast-lint/core"
import { loadFallback } from "./fallback.ts"
import { issueResults, SchemaValidator } from "./standalone.ts"
import type { AjvError, DialectName, SchemaResult } from "./types.ts"

const require = createRequire(import.meta.url)

interface AjvFunction {
  (value: unknown): boolean
  errors?: Record<string, unknown>[] | null
}
interface AjvInstance {
  compile(schema: unknown): AjvFunction
  getSchema(key: string): AjvFunction | undefined
  addSchema(schema: unknown, key?: string): unknown
}
type AjvClass = new (options: Record<string, unknown>) => AjvInstance

interface SpectralOptions {
  readonly schema: unknown
  readonly dialect?: DialectName
  readonly allErrors?: boolean
  readonly prepareResults?: (errors: AjvError[]) => void
}
interface SpectralContext {
  readonly path: Segment[]
  readonly documentInventory: object
  readonly document: object
  readonly rule: { readonly resolved: boolean }
}
type SchemaFunction = (value: unknown, options: SpectralOptions, context: SpectralContext) => SchemaResult[]
type Assign = (schema: unknown, dialect: string, allErrors: boolean) => AjvFunction

const spectralSchema = (require("@stoplight/spectral-functions") as { schema: SchemaFunction }).schema
const { createAjvInstances } = require("@stoplight/spectral-functions/dist/schema/ajv") as {
  createAjvInstances: () => Assign
}
const { detectDialect } = require("@stoplight/spectral-formats") as {
  detectDialect: (schema: unknown) => string | null
}

const plain = (errors: readonly Record<string, unknown>[] | null | undefined): unknown[] =>
  (errors ?? []).map(({ instancePath, schemaPath, keyword, params, message, propertyName }) => ({
    instancePath,
    schemaPath,
    keyword,
    params,
    message,
    ...(propertyName === undefined ? {} : { propertyName }),
  }))

const PATH: Segment[] = ["paths", "/a", "get"]

/** A SchemaValidator and Spectral's `schema` function with one document inventory (one set of Ajv instances). */
class Pair {
  readonly validator = new SchemaValidator()
  private readonly inventory = {}
  private readonly assign = createAjvInstances()

  /** Spectral's results and the validator's, for the same call. */
  results(value: unknown, options: SpectralOptions, resolved = true): [SchemaResult[], SchemaResult[]] {
    const context = { path: PATH, documentInventory: this.inventory, document: {}, rule: { resolved } }
    const expected = spectralSchema(value, options, context)
    const actual = this.validator.results(value, PATH, { ...options, resolved })
    return [expected, actual]
  }

  /** Ajv's outcome through Spectral's instances (`null`, the errors, or what it throws) and the validator's. */
  check(
    schema: unknown,
    value: unknown,
    options: { dialect?: DialectName; allErrors?: boolean } = {},
  ): [unknown, unknown] {
    const dialect =
      (options.dialect === undefined || options.dialect === "auto" ? detectDialect(schema) : options.dialect) ??
      "draft7"
    let expected: unknown
    try {
      const validate = this.assign(schema, dialect, options.allErrors ?? false)
      expected = validate(value) ? null : plain(validate.errors)
    } catch (error) {
      const name = (error as Error).constructor.name
      expected = { missing: name === "MissingRefError", message: (error as Error).message }
    }
    return [expected, this.validator.check(schema, value, options)]
  }
}

const D4 = "http://json-schema.org/draft-04/schema#"
const D6 = "http://json-schema.org/draft-06/schema#"
const D7 = "http://json-schema.org/draft-07/schema#"
const D2019 = "https://json-schema.org/draft/2019-09/schema"
const D2020 = "https://json-schema.org/draft/2020-12/schema"

interface Case {
  readonly schema: unknown
  readonly values: readonly unknown[]
  readonly dialect?: DialectName
  readonly allErrors?: boolean
}

const CASES: readonly Case[] = [
  { schema: { type: "string" }, values: ["x", 1, null, undefined] },
  {
    schema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "integer" }, tags: { items: { enum: ["a"] } } },
    },
    values: [{}, { id: 1 }, { id: "1", tags: ["b", "a"] }, []],
  },
  { schema: { oneOf: [{ type: "string" }, { type: "number" }] }, values: [1, true], allErrors: true },
  { schema: { anyOf: [{ minimum: 3 }, { maximum: 1 }] }, values: [2, 0] },
  { schema: { type: "number", exclusiveMinimum: true, minimum: 2 }, values: [2, 3], dialect: "draft4" },
  { schema: { $schema: D4, type: "number", exclusiveMinimum: true, minimum: 2 }, values: [2, 3] },
  { schema: { $schema: D4, type: "number", exclusiveMinimum: 2 }, values: [2] },
  { schema: { $schema: D6, type: "number", exclusiveMinimum: 2, contains: { const: 1 } }, values: [2, [2]] },
  // oxlint-disable-next-line unicorn/no-thenable -- `then` is the JSON Schema keyword
  { schema: { $schema: D7, if: { minimum: 5 }, then: { multipleOf: 2 } }, values: [7, 6, 3] },
  { schema: { type: "number", exclusiveMinimum: 2 }, values: [2], dialect: "draft6" },
  { schema: { type: "number", exclusiveMinimum: 2 }, values: [2], dialect: "auto" },
  { schema: { $schema: D2019, dependentRequired: { a: ["b"] } }, values: [{ a: 1 }] },
  { schema: { $schema: D2020, prefixItems: [{ type: "string" }], items: false }, values: [["a"], [1], ["a", 2]] },
  { schema: { prefixItems: [{ type: "string" }], items: false }, values: [["a", 2]], dialect: "draft2020-12" },
  { schema: { $schema: D2020, items: [{ type: "string" }] }, values: [[1]], dialect: "draft2019-09" },
  { schema: { $schema: "https://example.com/my-dialect", type: "string" }, values: [1] },
  { schema: { $schema: 5, type: "string" }, values: [1] },
  { schema: { $schema: "", type: "string" }, values: [1] },
  { schema: { $schema: "http://json-schema.org/schema", type: "string" }, values: [1] },
  { schema: { type: 5 }, values: [1] },
  { schema: { type: "string", minLength: -1 }, values: [1], allErrors: true },
  { schema: { $schema: D2019, type: "string", minContains: "x" }, values: [1] },
  { schema: { type: "string", pattern: "(" }, values: ["a"] },
  { schema: { enum: [] }, values: [1] },
  { schema: { definitions: { a: { $anchor: "1bad" } } }, values: [1] },
  {
    schema: { $defs: { a: { $anchor: "x" }, b: { $anchor: "x", type: "string" } } },
    values: [1],
    dialect: "draft2020-12",
  },
  { schema: { $id: "http://example.com/standalone/a.json", type: "string" }, values: [1, "x"] },
  {
    schema: { $id: "http://example.com/standalone/r.json", $schema: "http://example.com/standalone/r.json" },
    values: [1],
  },
  { schema: { $schema: "#/definitions/meta", definitions: { meta: { required: ["zz"] } } }, values: [1] },
  { schema: { $schema: "#/definitions/none", definitions: {} }, values: [1] },
  { schema: { $schema: `${D7}/definitions/none` }, values: [1] },
  { schema: { $ref: "#/definitions/s", definitions: { s: { type: "string" } }, minLength: 2 }, values: ["a", 1] },
  { schema: { $ref: D7 }, values: [{ type: "string" }, { examples: [] }] },
]

describe("before loadFallback()", () => {
  it("tells that a declined schema needs the fallback", () => {
    const validator = new SchemaValidator()
    const schema = { type: "string", errorMessage: "${0} must be text" }
    expect(validator.needsFallback(schema, { allErrors: true })).toBe(true)
    expect(validator.needsFallback(schema, { allErrors: false })).toBe(false)
    expect(validator.needsFallback({ type: "string" }, { allErrors: true })).toBe(false)
  })
})

describe("SchemaValidator.results (Spectral's `schema` function)", () => {
  for (const { schema, values, dialect, allErrors } of CASES) {
    const options = {
      schema,
      ...(dialect === undefined ? {} : { dialect }),
      ...(allErrors === undefined ? {} : { allErrors }),
    }
    it(JSON.stringify(options), async () => {
      await loadFallback()
      for (const both of [false, true]) {
        const pair = new Pair()
        for (const value of values) {
          for (const opts of both ? [{ ...options, allErrors: !(allErrors ?? false) }, options] : [options]) {
            const [expected, actual] = pair.results(value, opts)
            expect(actual).toEqual(expected)
          }
        }
      }
    })
  }

  it("ignores a missing reference on a resolved rule only", () => {
    for (const resolved of [true, false]) {
      const pair = new Pair()
      const [expected, actual] = pair.results(1, { schema: { $ref: "#/definitions/missing" } }, resolved)
      expect(actual).toEqual(expected)
      const [expectedOther, actualOther] = pair.results(1, { schema: { type: "string", pattern: "[" } }, resolved)
      expect(actualOther).toEqual(expectedOther)
    }
  })

  it("reports a missing reference when the rule is not known to be resolved", () => {
    const schema = { $ref: "#/definitions/missing" }
    const context = { path: PATH, documentInventory: {}, document: {} } as unknown as SpectralContext
    expect(new SchemaValidator().results(1, PATH, { schema })).toEqual(spectralSchema(1, { schema }, context))
  })

  it("passes Ajv's errors to prepareResults, which may rewrite them", () => {
    const pair = new Pair()
    const seen: unknown[] = []
    const prepareResults = (errors: AjvError[]): void => {
      seen.push(plain(errors as unknown as Record<string, unknown>[]))
      for (const error of errors) error.message += " (rewritten)"
    }
    const schema = { type: "object", properties: { a: { type: "string" } } }
    const [expected, actual] = pair.results({ a: 1 }, { schema, prepareResults })
    expect(actual).toEqual(expected)
    expect(seen[0]).toEqual(seen[1])
    expect(pair.results({ a: "x" }, { schema, prepareResults })).toEqual([[], []])
    expect(seen).toHaveLength(2)
  })

  it("reports the meta-schema issue of a schema object on its first use only", () => {
    const pair = new Pair()
    const schema = { type: "string", minLength: "two" }
    for (let round = 0; round < 3; round++) {
      const [expected, actual] = pair.results(1, { schema })
      expect(actual).toEqual(expected)
    }
    const [expected, actual] = pair.results(1, { schema, allErrors: true })
    expect(actual).toEqual(expected)
  })

  it("reports indexing errors on every use", () => {
    const pair = new Pair()
    const schema = { definitions: { a: { $anchor: "1bad" } } }
    for (let round = 0; round < 2; round++) {
      const [expected, actual] = pair.results(1, { schema })
      expect(actual).toEqual(expected)
    }
  })

  it("validates declined schemas with the fallback: errorMessage, unevaluated properties", async () => {
    await loadFallback()
    const pair = new Pair()
    const errorMessage = { type: "object", required: ["a"], errorMessage: { required: { a: "a is needed" } } }
    const metaInvalid = { type: "string", minLength: -1, errorMessage: "must be text" }
    const unevaluated = {
      $schema: D2020,
      properties: { a: true },
      anyOf: [{ properties: { b: true } }, { required: ["c"] }],
      unevaluatedProperties: false,
    }
    for (const [schema, value] of [
      [errorMessage, {}],
      [errorMessage, { a: 1 }],
      [unevaluated, { a: 1, b: 2, z: 3 }],
      [unevaluated, { a: 1 }],
      [metaInvalid, 1],
      [metaInvalid, 2],
    ] as const) {
      for (const allErrors of [true, false]) {
        const [expected, actual] = pair.results(value, { schema, allErrors })
        expect(actual).toEqual(expected)
      }
    }
  })
})

describe("SchemaValidator.check (Ajv's outcome)", () => {
  it("matches Ajv through Spectral's instances", async () => {
    await loadFallback()
    for (const { schema, values, dialect, allErrors } of CASES) {
      const pair = new Pair()
      for (const value of values) {
        if (value === undefined) continue
        const options = {
          ...(dialect === undefined ? {} : { dialect }),
          ...(allErrors === undefined ? {} : { allErrors }),
        }
        const [expected, actual] = pair.check(schema, value, options)
        expect([schema, value, actual]).toEqual([schema, value, expected])
      }
    }
  })

  it("rejects a boolean schema as Spectral's WeakMap does", () => {
    for (const schema of [true, false]) {
      const pair = new Pair()
      for (let round = 0; round < 2; round++) {
        const [expected, actual] = pair.check(schema, 1)
        expect(actual).toEqual(expected)
      }
    }
  })

  it("prepares a schema object once per instance and allErrors setting", () => {
    const validator = new SchemaValidator()
    const schema = { type: "string" }
    expect(validator.prepare(schema)).toBe(validator.prepare(schema))
    expect(validator.prepare(schema, { allErrors: true })).not.toBe(validator.prepare(schema))
    expect(validator.prepare(schema, { dialect: "draft4" })).not.toBe(validator.prepare(schema))
    expect(validator.prepare(schema, { dialect: "draft6" })).toBe(validator.prepare(schema, { dialect: "draft7" }))
    expect(validator.prepare(true)).not.toBe(validator.prepare(true))
    expect(validator.prepare(schema).instance).toBe("auto")
    expect(validator.prepare(schema).owner).toBe(validator)
  })

  it("reuses a schema compiled under the same `$id`, as `ajv.getSchema($id)` does", () => {
    const pair = new Pair()
    const id = "http://example.com/standalone/shared.json"
    const first = { $id: id, type: "string" }
    const second = { $id: id, type: "number" }
    for (const [schema, value] of [
      [first, 1],
      [second, 1],
      [second, "x"],
    ] as const) {
      const [expected, actual] = pair.check(schema, value)
      expect(actual).toEqual(expected)
    }
    expect(pair.validator.prepare(second)).toBe(pair.validator.prepare(first))
  })
})

describe("SchemaValidator options", () => {
  const AjvBase = (require("ajv") as { default: AjvClass }).default
  const addFormats = require("ajv-formats") as (ajv: AjvInstance) => void

  /** Spectral's default instance with schemas added by key (Ajv checks them when adding), then the outcome. */
  const withKnown = (
    known: Record<string, unknown>,
    schema: unknown,
    value: unknown,
    unicodeRegExp = false,
  ): unknown => {
    try {
      const ajv = new AjvBase({
        allErrors: false,
        meta: true,
        messages: true,
        strict: false,
        allowUnionTypes: true,
        logger: false,
        unicodeRegExp,
      })
      addFormats(ajv)
      ajv.addSchema(require("@stoplight/spectral-functions/dist/schema/draft4.json"))
      ajv.addSchema(require("ajv/dist/refs/json-schema-draft-06.json"))
      for (const [key, known_] of Object.entries(known)) ajv.addSchema(known_, key)
      const validate = ajv.compile(schema)
      return validate(value) ? null : plain(validate.errors)
    } catch (error) {
      const name = (error as Error).constructor.name
      return { missing: name === "MissingRefError", message: (error as Error).message }
    }
  }

  it("resolves references to schemas added by key or by their `$id`", () => {
    const known = {
      "shared.json": { type: "string", minLength: 2 },
      other: { $id: "http://example.com/known/other.json", type: "integer" },
    }
    const validator = new SchemaValidator({ schemas: known })
    for (const [schema, value] of [
      [{ $ref: "shared.json" }, "a"],
      [{ $ref: "shared.json" }, "ab"],
      [{ $ref: "other" }, 1.5],
      [{ $ref: "http://example.com/known/other.json" }, "x"],
      [{ $ref: "missing.json" }, 1],
    ] as const)
      expect(validator.check(schema, value)).toEqual(withKnown(known, schema, value))
  })

  it("uses a schema added by key as the meta-schema named by `$schema`", () => {
    const cases: [Record<string, unknown>, unknown][] = [
      [{ meta: { type: "object", required: ["x"] } }, { $schema: "meta", type: "string" }],
      [{ meta: { type: "object", properties: { type: { const: "string" } } } }, { $schema: "meta", type: "string" }],
      [{ meta: { $ref: "#/definitions/none" } }, { $schema: "meta", type: "string" }],
      [
        { meta: { $id: "http://example.com/known/meta.json", required: ["y"] } },
        { $schema: "http://example.com/known/meta.json" },
      ],
    ]
    for (const [known, schema] of cases)
      expect(new SchemaValidator({ schemas: known }).check(schema, 1)).toEqual(withKnown(known, schema, 1))
  })

  it("reports the `$schema` issues of schemas added by key", () => {
    for (const known of [{ k: { $schema: "http://example.com/unknown" } }, { k: { $schema: 5 } }])
      expect(new SchemaValidator({ schemas: known }).check({ type: "string" }, 1)).toEqual(
        withKnown(known, { type: "string" }, 1),
      )
  })

  it("checks schemas added by key against their meta-schema", () => {
    const message = (() => {
      try {
        spectralAjv("draft7", false, { k: { type: 5 } })
        return ""
      } catch (error) {
        return (error as Error).message
      }
    })()
    expect(message).toMatch(/^schema is invalid: /)
    expect(new SchemaValidator({ schemas: { k: { type: 5 } } }).check({ type: "string" }, 1)).toEqual({
      missing: false,
      message,
    })
  })

  it("validates against a meta-schema subschema named by $schema", () => {
    expectParity({ $schema: "http://json-schema.org/draft-07/schema#/definitions/nonNegativeInteger" }, [1], ["draft7"])
  })

  it("compiles patterns with or without the unicode flag", () => {
    const schema = { type: "string", pattern: "^\\p{L}+$" }
    for (const unicodeRegExp of [false, true]) {
      const validator = new SchemaValidator({ unicodeRegExp })
      for (const value of ["é", "p{L}", "1"])
        expect(validator.check(schema, value)).toEqual(withKnown({}, schema, value, unicodeRegExp))
    }
  })
})

describe("issueResults", () => {
  const missing = { missing: true, message: "can't resolve reference #/x from id #" }
  const other = { missing: false, message: "schema is invalid: data/type must be string" }

  it("drops a missing reference on a resolved rule, as Spectral ignores MissingRefError", () => {
    expect(issueResults(missing, ["a"], true)).toEqual([])
    expect(issueResults(missing, ["a"], false)).toEqual([{ message: missing.message, path: ["a"] }])
    expect(issueResults(other, ["a", 0], true)).toEqual([{ message: other.message, path: ["a", 0] }])
  })
})
