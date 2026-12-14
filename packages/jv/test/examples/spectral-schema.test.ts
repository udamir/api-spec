// The `schema` and `oasSchema` calls of the example kernels: JSON copies as JSON.parse(JSON.stringify()) makes them,
// and oasSchema against spectral-rulesets 1.23.1 for each plan, including repeated calls on one document inventory.

import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { SchemaValidator } from "../../src/standalone.ts"
import type { SchemaResult } from "../../src/types.ts"
import { jsonCopy, oasSchemaResults, type SpectralPlan } from "../../src/examples/spectral-schema.ts"

const require = createRequire(import.meta.url)
const spectralFormats = require("@stoplight/spectral-formats")
const oasSchema = require("@stoplight/spectral-rulesets/dist/oas/functions/oasSchema").default

const roundTrip = (value: unknown): string => {
  try {
    return JSON.stringify(JSON.parse(JSON.stringify(value)) as unknown)
  } catch (error) {
    return `throws ${(error as Error).constructor.name}: ${(error as Error).message}`
  }
}

const copied = (value: unknown): string => {
  try {
    return JSON.stringify(jsonCopy(value))
  } catch (error) {
    return `throws ${(error as Error).constructor.name}: ${(error as Error).message}`
  }
}

describe("JSON copies", () => {
  it("copy as a JSON round trip does, and throw what it throws", () => {
    const values: unknown[] = [
      1,
      -0,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      "a",
      true,
      null,
      [1, undefined, () => 1, Number.NaN],
      { a: undefined, b: new Date(0), c: { d: [-0] } },
      JSON.parse('{"__proto__": {"a": 1}}'),
      undefined,
      () => 1,
      Symbol("s"),
      10n,
    ]
    for (const value of values) expect(copied(value)).toBe(roundTrip(value))
    expect(Object.is(jsonCopy(-0), 0)).toBe(true)
    const object = { a: [1] }
    expect(jsonCopy(object)).not.toBe(object)
  })
})

const FORMATS: Readonly<Record<string, readonly string[]>> = {
  oas2: ["oas2"],
  oas3_0: ["oas3", "oas3_0"],
  oas3_1: ["oas3", "oas3_1"],
}

const PLANS: Readonly<Record<string, SpectralPlan>> = {
  oas2: { dialect: "draft4", nullable: true, oas2: true },
  oas3_0: { dialect: "draft4", nullable: true, oas2: false },
  oas3_1: { dialect: "draft2020-12", nullable: false, oas2: false },
}

const normalize = (call: () => readonly SchemaResult[]): string => {
  try {
    return JSON.stringify(call().map((r) => [r.message, r.path.map(String)]))
  } catch (error) {
    // Spectral throws AggregateErrors for invalid options, the test host TypeErrors
    return error instanceof SyntaxError ? "throws SyntaxError" : "throws"
  }
}

describe("oasSchema", () => {
  it("gives Spectral's results for each plan, a schema compiled anew while it does not compile", () => {
    const schemas: unknown[] = [
      { type: "string" },
      { type: "string", "x-nullable": true },
      { type: "string", nullable: true },
      { type: "string", required: true },
      { type: "string", minimum: "x" },
      { $schema: "https://example.com/y", type: "number" },
      { type: "string", "x-nullable": true, minimum: "x" },
      { $ref: "#/x" },
      new Date(0),
    ]
    for (const [name, plan] of Object.entries(PLANS)) {
      const formats = new Set((FORMATS[name] ?? []).map((format) => spectralFormats[format]))
      const inventory = {}
      const host = {
        validator: new SchemaValidator(),
        resolved: true,
        invalidOptions: (fn: string) => new TypeError(fn),
      }
      for (const schema of schemas)
        for (const value of [1, "x", undefined]) {
          const context = { document: { formats }, documentInventory: inventory, rule: { resolved: true }, path: ["p"] }
          const expected = normalize(() => oasSchema(value, { schema }, context))
          const actual = normalize(() => oasSchemaResults(value, schema, { plan, host, path: ["p"] }))
          expect([name, schema, value, actual]).toEqual([name, schema, value, expected])
        }
    }
  })
})
