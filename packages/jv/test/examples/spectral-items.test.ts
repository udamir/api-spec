// Which values oasExample validates and for which API side: the kernel against spectral-rulesets 1.23.1's `oasExample`
// on targets outside any document (Spectral's own copy path), and the scope helpers directly.

import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import type { SchemaResult } from "../../src/types.ts"
import { oasExampleResults } from "../../src/examples/spectral-example.ts"
import { mediaItems, schemaItems, scopeOf, versionOf, type ExampleOptions } from "../../src/examples/spectral-items.ts"
import { standaloneHost } from "../../src/examples/spectral-schema.ts"

const require = createRequire(import.meta.url)
const spectralFormats = require("@stoplight/spectral-formats")
const oracle = require("@stoplight/spectral-rulesets/dist/oas/functions/oasExample").default

const normalize = (results: readonly SchemaResult[] | undefined): string =>
  results === undefined ? "undefined" : JSON.stringify(results.map((r) => [r.message, r.path.map(String)]))

const outcome = (call: () => readonly SchemaResult[] | undefined): string => {
  try {
    return normalize(call())
  } catch (error) {
    return `throws ${(error as Error).constructor.name}`
  }
}

/** Spectral's and the kernel's results for a target that is no node of a document (OpenAPI 3.0 or 2.0 formats). */
const compare = (target: object, options: ExampleOptions, path: (string | number)[], oas2 = false) => {
  const formats = new Set(oas2 ? [spectralFormats.oas2] : [spectralFormats.oas3, spectralFormats.oas3_0])
  const context = { document: { formats }, documentInventory: {}, rule: { resolved: true }, path }
  const expected = outcome(() => oracle(target, options, context))
  const host = { ...standaloneHost(), invalidOptions: (fn: string) => new TypeError(fn) }
  const plan = { dialect: "draft4", nullable: true, oas2 } as const
  const call = { target, options, path, plan, raw: undefined, resolved: undefined, oas2, resolvedRule: true, host }
  return { expected, actual: outcome(() => oasExampleResults(call)) }
}

const pet = () => ({
  type: "object",
  required: ["r", "w"],
  properties: { r: { readOnly: true }, w: { writeOnly: true } },
})

describe("oasExample's values", () => {
  const M2: ExampleOptions = { schemaField: "schema", oasVersion: 2, type: "media" }
  const M3: ExampleOptions = { schemaField: "schema", oasVersion: 3, type: "media" }
  const S2: ExampleOptions = { schemaField: "$", oasVersion: 2, type: "schema" }
  const S3: ExampleOptions = { schemaField: "$", oasVersion: 3, type: "schema" }
  const string = { type: "string" }

  it("reads media examples as Spectral does", () => {
    const cases: [object, ExampleOptions][] = [
      [{ schema: string, example: 1, examples: { a: { value: 2 } } }, M3],
      [{ schema: string, example: undefined, examples: { a: { value: 2 } } }, M3],
      [{ schema: string, examples: { a: { value: 1, externalValue: "x" }, b: null, c: [1], d: {}, e: 5 } }, M3],
      [{ schema: string, examples: [{ value: 1 }, { externalValue: "x" }] }, M3],
      [{ schema: string, examples: "ab" }, M3],
      [{ schema: string, examples: { a: Object.create({ value: 2 }) } }, M3],
      [{ schema: string, examples: { a: Object.assign(Object.create({ externalValue: 1 }), { value: 1 }) } }, M3],
      [Object.assign(Object.create({ example: 5 }), { schema: string }), M3],
      [{ schema: string, "x-example": 1 }, M3],
      [{ schema: string, example: 1, examples: { a: 2, b: null } }, M2],
      [{ schema: string, examples: [1, 2] }, M2],
      [{ schema: string, examples: "ab" }, M2],
      [{ schema: string, examples: null }, M2],
      [{ schema: string }, M2],
      [{ ...string, example: 1, "x-example": 2, default: 3, examples: [4] }, S3],
      [{ ...string, example: 1, "x-example": 2, default: 3 }, S2],
      [Object.assign(Object.create({ default: 5 }), string), S3],
      [
        { ...string, example: 1 },
        { schemaField: "$", oasVersion: 3 },
      ],
    ]
    for (const [target, options] of cases) {
      const { expected, actual } = compare(target, options, ["p"])
      expect([target, options, actual]).toEqual([target, options, expected])
    }
  })

  it("relaxes required properties of media examples by the request and response paths of the version", () => {
    const paths: (string | number)[][] = [
      ["components", "requestBodies", "B", "content", "x"],
      ["paths", 0, "post", "requestBody"],
      ["components", "responses"],
      ["paths", "/a", "post", "responses", "200"],
      ["responses", "R"],
      ["paths", "/a", "post", "callbacks", "c", "u", "post", "requestBody"],
      ["x"],
      [],
    ]
    for (const path of paths)
      for (const [target, options] of [
        [{ schema: pet(), example: {} }, M3],
        [{ schema: pet(), examples: { "a/b": {} } }, M2],
        [{ ...pet(), example: {} }, S3],
      ] as const) {
        const { expected, actual } = compare(target, options, path, options === M2)
        expect([path, options, actual]).toEqual([path, options, expected])
      }
  })

  it("needs the OpenAPI version for the scope of media items and for the items", () => {
    expect(() => versionOf({})).toThrow("oasExample needs the oasVersion option")
    expect(() => scopeOf({ type: "media" }, [])).toThrow(TypeError)
    expect(scopeOf({ type: "schema" }, [])).toBeNull()
    expect(scopeOf({ oasVersion: 2, type: "media" }, ["x"])).toBeNull()
    expect(() => mediaItems({}, {}, [])).toThrow(TypeError)
    expect(() => schemaItems({}, {}, [])).toThrow(TypeError)
    expect(versionOf({ oasVersion: 2 })).toBe(2)
  })
})
