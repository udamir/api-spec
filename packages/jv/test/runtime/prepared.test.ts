// PreparedSchema and validateWith: Ajv's errors (or `null`) for a value, compile issues found at construction, and
// Ajv's stack overflow on endless recursion reported as its message. The oracle is Ajv configured as Spectral's
// default (draft-07) instance.

import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { Compiler } from "../../src/compile/compiler.ts"
import { VOCAB_7 } from "../../src/core/constants.ts"
import { PreparedSchema, validateWith } from "../../src/runtime/prepared.ts"
import { Resources } from "../../src/compile/resources.ts"
import { SchemaValidator } from "../../src/standalone/validator.ts"
import { standardDraft04 } from "../oracle.ts"
import { State } from "../../src/runtime/state.ts"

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
  standardDraft04(ajv)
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

  it("finds the compile issue of its root when none is given", () => {
    const invalid = { type: "string", pattern: "(" }
    const compiler = compilerOf(invalid)
    const prepared = PreparedSchema.of(compiler, compiler.node(invalid), { always: null, once: null })
    expect(prepared.issue).toEqual(oracle(invalid, "x"))
    expect(prepared.takeFirstIssue()).toBeNull()
  })

  it("reports the first-compile issue once, and not when an issue is always reported", () => {
    const compiler = compilerOf(schema)
    const once = { missing: false, message: "schema is invalid: data/type must be string" }
    const prepared = PreparedSchema.of(compiler, compiler.node(schema), { always: null, once })
    expect(prepared.issue).toBeNull()
    expect(prepared.takeFirstIssue()).toBe(once)
    expect(prepared.takeFirstIssue()).toBeNull()
    const always = { missing: false, message: "Invalid value used as weak map key" }
    const both = PreparedSchema.of(compiler, compiler.node(schema), { always, once })
    expect(both.issue).toBe(always)
    expect(both.takeFirstIssue()).toBeNull()
  })

  it("keeps a given issue", () => {
    const compiler = compilerOf(schema)
    const issue = { missing: false, message: "given" }
    const prepared = PreparedSchema.of(compiler, compiler.node(schema), { always: issue, once: null })
    expect(prepared.issue).toBe(issue)
  })

  it("reports the stack overflow of endless recursion as Ajv does", () => {
    const recursive = { properties: { a: { $ref: "#" } } }
    const value = nested(20_000)
    const expected = oracle(recursive, value)
    expect(expected).toEqual({ missing: false, message: "Maximum call stack size exceeded" })
    // In-process, vitest's module wrappers can turn the overflow into a TypeError; plain Node is what runs in use.
    const script = `import { SchemaValidator } from ${JSON.stringify(new URL("../../src/index.ts", import.meta.url).href)}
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
