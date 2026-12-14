// The AsyncAPI example kernels against spectral-rulesets 1.23.1 (`asyncApi2MessageExamplesValidation`,
// `asyncApiSchemaValidation`) and parser-js's example loop, and the Spectral `schema` call they share.

import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { SchemaValidator } from "../../src/standalone.ts"
import type { SchemaResult } from "../../src/types.ts"
import {
  messageExampleResults,
  payloadExampleResults,
  schemaExampleResults,
} from "../../src/examples/spectral-asyncapi.ts"
import { oasSchemaResults, runSchema, standaloneHost, type SpectralHost } from "../../src/examples/spectral-schema.ts"

const require = createRequire(import.meta.url)
const aas = (name: string) => require(`@stoplight/spectral-rulesets/dist/asyncapi/functions/${name}`).default

const context = (path: (string | number)[]) => ({
  document: { formats: new Set() },
  documentInventory: {},
  rule: { resolved: true },
  path,
})

const plain = (results: readonly SchemaResult[] | undefined): unknown =>
  results?.map((r) => ({ message: r.message, path: r.path.map(String) }))

const outcome = (call: () => unknown): unknown => {
  try {
    return plain(call() as SchemaResult[] | undefined)
  } catch {
    return "throws"
  }
}

/** A list with a hole at `index` (parsed JSON and YAML have none; Spectral's functions read them in their own way). */
const withHole = (items: unknown[], index: number): unknown[] => {
  const list = [...items]
  // oxlint-disable-next-line typescript/no-array-delete -- the hole is the case under test
  delete list[index]
  return list
}

const host = (): SpectralHost => ({ ...standaloneHost(), invalidOptions: (fn) => new TypeError(fn) })

describe("AsyncAPI message examples", () => {
  const messages: unknown[] = [
    { payload: { type: "string" }, examples: [{ payload: 1 }, { headers: { a: 1 } }, { payload: "x" }] },
    { headers: { type: "object", properties: { a: { type: "string" } } }, examples: [{ headers: { a: 1 } }] },
    { payload: { type: "object", required: ["a"] }, examples: [{ payload: {} }, {}] },
    { payload: 1, examples: [{ payload: 1 }] },
    { examples: "x" },
    { examples: [] },
    { examples: [null] },
    { payload: { type: "string" } },
    { payload: { type: "string" }, examples: withHole([0, { payload: 1 }], 0) },
    { payload: [], examples: withHole([{ payload: 1 }, 0], 1) },
    { payload: null, headers: { type: "string" }, examples: [{ payload: 1, headers: 2 }, 1, "x"] },
    { payload: { type: 5 }, examples: [{ payload: "a" }, { payload: 1 }] },
    { payload: { type: "string" }, examples: 0 },
    { payload: { type: "string" }, examples: { a: { payload: 1 } } },
  ]

  it("gives Spectral's results", () => {
    const oracle = aas("asyncApi2MessageExamplesValidation")
    for (const message of messages) {
      const expected = outcome(() => oracle(message, null, context(["m"])))
      const actual = outcome(() => messageExampleResults(message as object, ["m"], host()))
      expect([message, actual]).toEqual([message, expected])
    }
  })
})

describe("AsyncAPI schema defaults and examples", () => {
  const schemas: unknown[] = [
    { type: "string", default: 1, examples: ["a", 2] },
    { type: "object", required: ["a"], default: {}, examples: [{}, { a: 1 }] },
    { type: "string" },
    { type: "string", minimum: "x", examples: [1, 2], default: 1 },
    { type: "number", examples: [true, "a", 1, null], default: "a" },
    { type: 5, examples: withHole(["a", 1, 0, 2], 2) },
    { $schema: "https://example.com/y", type: "number", examples: ["a", 1, "b"] },
  ]

  it("gives Spectral's results", () => {
    const oracle = aas("asyncApiSchemaValidation")
    for (const schema of schemas)
      for (const type of ["default", "examples"] as const) {
        const expected = outcome(() => oracle(schema, { type }, context(["s"])))
        const actual = outcome(() => schemaExampleResults(schema as object, type, ["s"], host()))
        expect([schema, type, actual]).toEqual([schema, type, expected])
      }
  })
})

describe("parser-js message examples", () => {
  it("validates each payload, reading every example also without a schema", () => {
    const schema = { type: "string" }
    expect(plain(payloadExampleResults([{ payload: 1 }, {}, { payload: "a" }], schema, ["m"], host()))).toEqual([
      { message: '"payload" property type must be string', path: ["m", "examples", "0", "payload"] },
    ])
    expect(payloadExampleResults([{ payload: 1 }], undefined, ["m"], host())).toEqual([])
    expect(payloadExampleResults([1], schema, ["m"], host())).toEqual([])
    expect(() => payloadExampleResults([null], undefined, ["m"], host())).toThrow(TypeError)
    expect(() => payloadExampleResults([{ payload: 1 }], 1, ["m"], host())).toThrow("schema")
    // the loop visits the entries of the list: holes are skipped
    expect(payloadExampleResults(withHole([0, { payload: 1 }], 0), schema, ["m"], host())).toHaveLength(1)
  })

  it("lists that the input check would reject: none checks nothing, others fail as a list's map does", () => {
    const schema = { type: "string" }
    const fragment = { type: "string", default: 1 }
    expect(schemaExampleResults(fragment, "examples", ["s"], host())).toEqual([])
    const examples = "x" as unknown as readonly unknown[]
    expect(() => schemaExampleResults({ ...schema, examples }, "examples", ["s"], host())).toThrow(TypeError)
  })
})

describe("Spectral's schema call", () => {
  it("reports what the validator throws, and wraps what is not an error", () => {
    const throwing = (thrown: unknown): SpectralHost => ({
      ...host(),
      validator: Object.assign(new SchemaValidator(), {
        check: () => {
          throw thrown
        },
      }),
    })
    expect(runSchema(throwing(new Error("boom")), 1, { schema: {} }, ["a"])).toEqual({
      results: [{ message: "boom", path: ["a"] }],
      issue: true,
    })
    expect(() => runSchema(throwing("text"), 1, { schema: {} }, ["a"])).toThrow("Unexpected error")
    expect(runSchema(host(), undefined, { schema: {} }, ["a"]).results).toEqual([
      { message: '#{{print("property")}}must exist', path: ["a"] },
    ])
    expect(runSchema(host(), 1, { schema: { $ref: "#/missing" } }, ["a"])).toEqual({ results: [], issue: true })
  })

  it("the standalone host throws TypeErrors for invalid options", () => {
    expect(standaloneHost().invalidOptions("schema", {})).toBeInstanceOf(TypeError)
    expect(standaloneHost().resolved).toBe(true)
  })

  it("oasSchema: undefined and invalid schemas, OpenAPI 2.0 copies dropped after a compile issue", () => {
    const oas2 = { dialect: "draft4", nullable: true, oas2: true } as const
    const call = { plan: oas2, host: host(), path: ["p"] }
    expect(() => oasSchemaResults(1, undefined, call)).toThrow(SyntaxError)
    expect(() => oasSchemaResults(1, 1, call)).toThrow("schema")
    expect(() => oasSchemaResults(1, new Date(0), call)).toThrow("schema")
    const nullable = { type: "string", "x-nullable": true }
    expect(plain(oasSchemaResults(1, nullable, call))).toEqual([
      { message: '"p" property type must be string,null', path: ["p"] },
    ])
    const broken = { type: "string", minimum: "x" }
    expect(oasSchemaResults(1, broken, call)).toHaveLength(1)
    expect(oasSchemaResults(1, broken, call)).toHaveLength(1)
  })
})
