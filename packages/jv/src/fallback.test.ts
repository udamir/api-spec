// The lazy Ajv fallback, differential against Ajv configured as Spectral's `schema` function configures it (Ajv,
// Ajv2019, Ajv2020 with ajv-formats, ajv-errors when allErrors, Spectral's draft-04 and draft-06 meta-schemas on the
// default instance), with the schemas the interpreter declines: `errorMessage` with allErrors, `unevaluated*`
// merged at run time.

import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { fallbackErrors, fallbackLoaded, loadFallback, type FallbackTarget } from "./fallback.ts"
import { FORMAT_NAMES } from "./formats.ts"
import { SchemaValidator } from "./standalone.ts"
import { spectralAjv as spectralAjvForDialect } from "../test/oracle.ts"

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
type Name = "auto" | "draft2019-09" | "draft2020-12"

const CLASSES: Readonly<Record<Name, AjvClass>> = {
  auto: (require("ajv") as { default: AjvClass }).default,
  "draft2019-09": (require("ajv/dist/2019") as { default: AjvClass }).default,
  "draft2020-12": (require("ajv/dist/2020") as { default: AjvClass }).default,
}
const addFormats = require("ajv-formats") as (ajv: AjvInstance) => void
const ajvErrors = require("ajv-errors") as (ajv: AjvInstance) => void

interface Oracle {
  readonly name: Name
  readonly allErrors: boolean
  readonly known?: readonly (readonly [string, unknown])[]
  readonly unicodeRegExp?: boolean
}

/** One of Spectral's Ajv instances (spectral-functions/src/schema/ajv.ts), with schemas added by key. */
const spectralAjv = ({ name, allErrors, known = [], unicodeRegExp = false }: Oracle): AjvInstance => {
  const ajv = new CLASSES[name]({
    allErrors,
    meta: true,
    messages: true,
    strict: false,
    allowUnionTypes: true,
    logger: false,
    unicodeRegExp,
  })
  addFormats(ajv)
  if (allErrors) ajvErrors(ajv)
  if (name === "auto") {
    ajv.addSchema(require("@stoplight/spectral-functions/dist/schema/draft4.json"))
    ajv.addSchema(require("ajv/dist/refs/json-schema-draft-06.json"))
  }
  for (const [key, schema] of known) ajv.addSchema(schema, key)
  return ajv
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

const draft4Ajv = (allErrors: boolean) => spectralAjvForDialect("draft4", allErrors)

const oracleInstances = new Map<string, AjvInstance>()

/** Spectral's `ajv.getSchema($id) ?? ajv.compile(schema)`, then the errors or what Ajv throws. */
const oracle = (options: Oracle, schema: unknown, value: unknown): unknown => {
  try {
    const key = JSON.stringify(options)
    const ajv = oracleInstances.get(key) ?? spectralAjv(options)
    oracleInstances.set(key, ajv)
    const id = typeof schema === "object" && schema !== null ? (schema as { $id?: unknown }).$id : undefined
    const validate = (typeof id === "string" ? ajv.getSchema(id) : undefined) ?? ajv.compile(schema)
    return validate(value) ? null : plain(validate.errors)
  } catch (error) {
    return { missing: false, message: (error as Error).message }
  }
}

const target = (schema: unknown, instance: string, rest: Partial<FallbackTarget> = {}): FallbackTarget => ({
  schema,
  instance,
  unicodeRegExp: false,
  owner: {},
  known: [],
  ...rest,
})

const nested = (depth: number): unknown => {
  let value: unknown = 1
  for (let i = 0; i < depth; i++) value = { a: value }
  return value
}

const UNEVALUATED = {
  properties: { a: { type: "integer" } },
  anyOf: [{ properties: { b: { type: "string" } } }, { required: ["c"] }],
  unevaluatedProperties: false,
}

describe("before loadFallback()", () => {
  it("is not loaded and refuses to validate", () => {
    expect(fallbackLoaded()).toBe(false)
    expect(() => fallbackErrors(target({ errorMessage: "x" }, "auto"), 1, true)).toThrow(
      "await loadFallback() before validating this schema",
    )
  })

  it("tells which schemas need it", () => {
    const validator = new SchemaValidator()
    // errorMessage is interpreted natively; its `${pointer}` templates are left to the fallback.
    expect(validator.needsFallback({ type: "string", errorMessage: "x" }, { allErrors: true })).toBe(false)
    expect(validator.needsFallback({ type: "string", errorMessage: "${0} is bad" }, { allErrors: true })).toBe(true)
    expect(validator.needsFallback({ type: "string", errorMessage: "${0} is bad" }, { allErrors: false })).toBe(false)
  })
})

describe("loadFallback()", () => {
  it("loads Ajv and ajv-errors once", async () => {
    expect(await loadFallback()).toBe(true)
    expect(fallbackLoaded()).toBe(true)
    expect(await loadFallback()).toBe(true)
    expect(new SchemaValidator().needsFallback({ errorMessage: "x" }, { allErrors: true })).toBe(false)
  })
})

describe("fallbackErrors (after loadFallback())", () => {
  const instances: readonly Name[] = ["auto", "draft2019-09", "draft2020-12"]

  it("applies ajv-errors' errorMessage with allErrors", async () => {
    await loadFallback()
    const schemas = [
      { type: "string", minLength: 2, errorMessage: "must be a long string" },
      {
        type: "object",
        required: ["a"],
        properties: { a: { type: "number" } },
        errorMessage: { required: { a: "a is required" }, properties: { a: "a must be a number" } },
      },
      { propertyNames: { maxLength: 1 }, errorMessage: { type: "must be an object" } },
      { items: { type: "string", errorMessage: { type: "items must be strings" } } },
    ]
    const values = ["x", "long", {}, { a: "1" }, { abc: 1 }, [1, "a"], 5]
    for (const name of instances)
      for (const schema of schemas)
        for (const value of values)
          expect(fallbackErrors(target(schema, name), value, true)).toEqual(
            oracle({ name, allErrors: true }, schema, value),
          )
  })

  it("evaluates unevaluatedProperties/unevaluatedItems at run time", async () => {
    await loadFallback()
    const items = { prefixItems: [true], anyOf: [{ prefixItems: [true, true] }, true], unevaluatedItems: false }
    for (const name of ["draft2019-09", "draft2020-12"] as const)
      for (const allErrors of [false, true]) {
        const owner = {}
        for (const value of [{ a: 1 }, { a: 1, b: "x" }, { a: 1, c: 2, d: 3 }, { a: "x", d: 3 }, 5])
          expect(fallbackErrors(target(UNEVALUATED, name, { owner }), value, allErrors)).toEqual(
            oracle({ name, allErrors }, UNEVALUATED, value),
          )
        if (name === "draft2020-12")
          for (const value of [[1], [1, 2], [1, 2, 3]])
            expect(fallbackErrors(target(items, name, { owner }), value, allErrors)).toEqual(
              oracle({ name, allErrors }, items, value),
            )
      }
  })

  it("checks every format as ajv-formats does", async () => {
    await loadFallback()
    const values = [
      "",
      "x",
      "2020-01-01",
      "2020-02-30",
      "12:00:00Z",
      "25:00:00Z",
      "2020-01-01T12:00:00Z",
      "P1D",
      "http://a.b/c",
      "/relative",
      "{x}",
      "a@b.co",
      "host.example",
      "1.2.3.4",
      "::1",
      "^(",
      "123e4567-e89b-12d3-a456-426614174000",
      "/a/b",
      "#/a",
      "0/a",
      "aGVsbG8=",
      1,
      2 ** 31,
      1.5,
    ]
    const owner = {}
    for (const format of FORMAT_NAMES) {
      const schema = { format, errorMessage: { type: "never reported" } }
      for (const value of values)
        expect([format, value, fallbackErrors(target(schema, "auto", { owner }), value, true)]).toEqual([
          format,
          value,
          oracle({ name: "auto", allErrors: true }, schema, value),
        ])
    }
  })

  it("compiles with the unicodeRegExp setting of the target", async () => {
    await loadFallback()
    const schema = { type: "string", pattern: "^\\p{L}+$", errorMessage: { type: "x" } }
    for (const unicodeRegExp of [false, true])
      for (const value of ["é", "p{L}", "1"])
        expect(fallbackErrors(target(schema, "auto", { unicodeRegExp }), value, true)).toEqual(
          oracle({ name: "auto", allErrors: true, unicodeRegExp }, schema, value),
        )
  })

  it("knows the schemas added by key and reuses a known schema with the same `$id`", async () => {
    await loadFallback()
    const known = [
      ["shared", { type: "string", minLength: 3 }],
      ["by-id", { $id: "http://example.com/known.json", type: "integer" }],
    ] as const
    const byKey = { $ref: "shared", errorMessage: { type: "x" } }
    const byId = { $id: "http://example.com/known.json", type: "string", errorMessage: { type: "x" } }
    for (const [schema, value] of [
      [byKey, "ab"],
      [byKey, 1],
      [byId, "text"],
      [byId, 1.5],
    ] as const) {
      expect(fallbackErrors(target(schema, "auto", { known }), value, true)).toEqual(
        oracle({ name: "auto", allErrors: true, known }, schema, value),
      )
    }
  })

  it("reports what Ajv throws while compiling, every time", async () => {
    await loadFallback()
    const invalid = target({ type: "string", pattern: "(", errorMessage: "x" }, "auto")
    const expected = oracle({ name: "auto", allErrors: true }, invalid.schema, "a")
    expect(fallbackErrors(invalid, "a", true)).toEqual(expected)
    expect(fallbackErrors(invalid, "b", true)).toEqual(expected)
    const unknownKey = target({ $ref: "http://example.com/none.json", errorMessage: "x" }, "draft2020-12")
    expect(fallbackErrors(unknownKey, 1, true)).toEqual({
      missing: true,
      message: (oracle({ name: "draft2020-12", allErrors: true }, unknownKey.schema, 1) as { message: string }).message,
    })
  })

  it("compiles a meta-invalid schema again, as Spectral's later calls do (the first call reported the issue)", async () => {
    await loadFallback()
    const { createAjvInstances } = require("@stoplight/spectral-functions/dist/schema/ajv") as {
      createAjvInstances: () => (schema: unknown, dialect: string, allErrors: boolean) => AjvFunction
    }
    const schema = { type: "string", minLength: -1, errorMessage: "must be text" }
    const assign = createAjvInstances()
    expect(() => assign(schema, "draft7", true)).toThrow("schema is invalid: data/minLength must be >= 0")
    const validate = assign(schema, "draft7", true)
    for (const value of [1, "x"])
      expect(fallbackErrors(target(schema, "auto"), value, true)).toEqual(
        validate(value) ? null : plain(validate.errors),
      )
  })

  it("validates draft 4 schemas with ajv-draft-04", async () => {
    await loadFallback()
    const schema = { type: "string", errorMessage: "text expected" }
    const validate = draft4Ajv(true).compile(schema)
    expect(validate(1)).toBe(false)
    expect(fallbackErrors(target(schema, "draft4"), 1, true)).toEqual(
      plain(validate.errors as unknown as Record<string, unknown>[]),
    )
  })

  it("has no instance for an unknown dialect", async () => {
    await loadFallback()
    const outcome = fallbackErrors(target({ errorMessage: "x" }, "draft3"), 1, true)
    expect(outcome).toMatchObject({ missing: false, message: expect.stringContaining("draft3") })
  })

  it("validates boolean schemas", async () => {
    await loadFallback()
    for (const schema of [true, false])
      expect(fallbackErrors(target(schema, "draft2020-12"), 1, false)).toEqual(
        oracle({ name: "draft2020-12", allErrors: false }, schema, 1),
      )
  })

  it("keeps one compiled function per target and allErrors setting", async () => {
    await loadFallback()
    const shared = target(UNEVALUATED, "draft2020-12")
    for (const allErrors of [true, false, true])
      expect(fallbackErrors(shared, { a: 1, z: 1 }, allErrors)).toEqual(
        oracle({ name: "draft2020-12", allErrors }, UNEVALUATED, { a: 1, z: 1 }),
      )
  })

  it("reports Ajv's stack overflow as its message", async () => {
    await loadFallback()
    const recursive = { properties: { a: { $ref: "#" } }, errorMessage: { type: "x" } }
    const value = nested(20_000)
    const expected = oracle({ name: "auto", allErrors: true }, recursive, value)
    expect(expected).toEqual({ missing: false, message: "Maximum call stack size exceeded" })
    expect(fallbackErrors(target(recursive, "auto"), value, true)).toEqual(expected)
  })

  it("rethrows other errors of the validation function", async () => {
    await loadFallback()
    const schema = { properties: { a: { type: "string" } }, errorMessage: "x" }
    const value = {
      get a(): unknown {
        throw new TypeError("unreadable")
      },
    }
    expect(() => fallbackErrors(target(schema, "auto"), value, true)).toThrow("unreadable")
  })
})
