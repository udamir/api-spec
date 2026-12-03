// PreparedSchema and validateWith: Ajv's errors (or `null`) for a value, compile issues found at construction, and
// Ajv's stack overflow on endless recursion reported as its message. The oracle is Ajv configured as Spectral's
// default (draft-07) instance.

import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { Compiler } from "./compiler.ts"
import { VOCAB_7 } from "./constants.ts"
import { PreparedSchema, validateWith } from "./prepared.ts"
import { Resources } from "./resources.ts"
import { SchemaValidator } from "./standalone.ts"
import { State } from "./state.ts"

const require = createRequire(import.meta.url)

interface AjvFunction {
  (value: unknown): boolean
  errors?: Record<string, unknown>[] | null
}
interface AjvInstance {
  compile(schema: unknown): AjvFunction
  addSchema(schema: unknown, key?: string): unknown
}
type AjvClass = new (options: Record<string, unknown>) => AjvInstance

const Ajv = (require("ajv") as { default: AjvClass }).default
const addFormats = require("ajv-formats") as (ajv: AjvInstance) => void
const ajvErrors = require("ajv-errors") as (ajv: AjvInstance) => void

/** Spectral's default (draft-07) Ajv instance. */
const spectralAjv = (allErrors: boolean): AjvInstance => {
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
  ajv.addSchema(require("@stoplight/spectral-functions/dist/schema/draft4.json"))
  ajv.addSchema(require("ajv/dist/refs/json-schema-draft-06.json"))
  return ajv
}

/** Ajv's outcome: `null`, the errors (as the validator reports them), or what it throws. */
const oracle = (schema: unknown, value: unknown, allErrors = false): unknown => {
  try {
    const validate = spectralAjv(allErrors).compile(schema)
    if (validate(value)) return null
    return (validate.errors ?? []).map(({ instancePath, schemaPath, keyword, params, message }) => ({
      instancePath,
      schemaPath,
      keyword,
      params,
      message,
    }))
  } catch (error) {
    return { missing: false, message: (error as Error).message }
  }
}

const nested = (depth: number): unknown => {
  let value: unknown = 1
  for (let i = 0; i < depth; i++) value = { a: value }
  return value
}

const compilerOf = (raw: unknown): Compiler =>
  new Compiler(new Resources(raw, { idKey: "$id", cuts: false }), { vocab: VOCAB_7, applyRefSiblings: true })

describe("PreparedSchema", () => {
  const schema = {
    type: "object",
    required: ["id"],
    properties: { id: { type: "integer", minimum: 1 }, tags: { type: "array", items: { type: "string" } } },
  }

  it("returns null for a valid value and Ajv's errors otherwise", () => {
    const prepared = new SchemaValidator().prepare(schema)
    expect(prepared.errors({ id: 2, tags: ["a"] }, false)).toBe(oracle(schema, { id: 2, tags: ["a"] }))
    for (const value of [{}, { id: 0, tags: [1, "b", 2] }, "x"]) {
      expect(prepared.errors(value, false)).toEqual(oracle(schema, value))
      expect(prepared.errors(value, true)).toEqual(oracle(schema, value, true))
    }
  })

  it("returns fresh error arrays from one call to the next", () => {
    const prepared = new SchemaValidator().prepare(schema)
    const first = prepared.errors({}, false)
    const second = prepared.errors({ id: 0 }, false)
    expect(first).not.toBe(second)
    expect(first).toEqual(oracle(schema, {}))
    expect(second).toEqual(oracle(schema, { id: 0 }))
  })

  it("exposes the raw schema and the compiler's unicodeRegExp", () => {
    const prepared = new SchemaValidator({ unicodeRegExp: true }).prepare(schema)
    expect(prepared.schema).toBe(schema)
    expect(prepared.unicodeRegExp).toBe(true)
    expect(new SchemaValidator().prepare(schema).unicodeRegExp).toBe(false)
  })

  it("finds the compile issue of its root when none is given", () => {
    const invalid = { type: "string", pattern: "(" }
    const compiler = compilerOf(invalid)
    const prepared = new PreparedSchema(compiler, compiler.node(invalid), { always: null, once: null }, null)
    expect(prepared.issue).toEqual(oracle(invalid, "x"))
    expect(prepared.declined).toBeNull()
    expect(prepared.takeFirstIssue()).toBeNull()
  })

  it("reports the first-compile issue once, and not when an issue is always reported", () => {
    const compiler = compilerOf(schema)
    const once = { missing: false, message: "schema is invalid: data/type must be string" }
    const prepared = new PreparedSchema(compiler, compiler.node(schema), { always: null, once }, null)
    expect(prepared.issue).toBeNull()
    expect(prepared.takeFirstIssue()).toBe(once)
    expect(prepared.takeFirstIssue()).toBeNull()
    const always = { missing: false, message: "Invalid value used as weak map key" }
    const both = new PreparedSchema(compiler, compiler.node(schema), { always, once }, null)
    expect(both.issue).toBe(always)
    expect(both.takeFirstIssue()).toBeNull()
  })

  it("keeps a given issue and declined keyword, and owns its own fallback instances by default", () => {
    const compiler = compilerOf(schema)
    const issue = { missing: false, message: "given" }
    const prepared = new PreparedSchema(compiler, compiler.node(schema), { always: issue, once: null }, "errorMessage")
    expect(prepared.issue).toBe(issue)
    expect(prepared.declined).toBe("errorMessage")
    expect(prepared.owner).toBe(prepared)
    expect(prepared.known).toEqual([])
    expect(prepared.instance).toBe("auto")
  })

  it("reports the stack overflow of endless recursion as Ajv does", () => {
    const recursive = { properties: { a: { $ref: "#" } } }
    const value = nested(20_000)
    const expected = oracle(recursive, value)
    expect(expected).toEqual({ missing: false, message: "Maximum call stack size exceeded" })
    // In-process, vitest's module wrappers can turn the overflow into a TypeError; plain Node is what runs in use.
    const script = `import { SchemaValidator } from ${JSON.stringify(new URL("./index.ts", import.meta.url).href)}
let v = {}; for (let i = 0; i < 20000; i++) v = { a: v }
console.log(JSON.stringify(new SchemaValidator().prepare(${JSON.stringify(recursive)}).errors(v, false)))`
    const child = spawnSync(process.execPath, ["--conditions=source", "--input-type=module", "-e", script], {
      encoding: "utf8",
    })
    expect(JSON.parse(child.stdout)).toEqual(expected)
  })
})

describe("validateWith", () => {
  it("rethrows errors other than a stack overflow", () => {
    const schema = { properties: { a: { type: "string" } } }
    const compiler = new Compiler(new Resources(schema, { idKey: "$id", cuts: false }), { vocab: VOCAB_7 })
    const value = {
      get a(): unknown {
        throw new TypeError("unreadable")
      },
    }
    expect(() => validateWith(new State(compiler), compiler.node(schema), value, false)).toThrow("unreadable")
  })
})
