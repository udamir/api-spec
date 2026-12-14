// The example validator's `spectral` semantics on OpenAPI: the plan per version, a site's items validated as one
// oasExample call (Spectral's meta-schema check on the call's first compile), against spectral-rulesets 1.23.1.

import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { planFor, spectralSite } from "../../src/examples/spectral-site.ts"
import type { ExampleItem, ExampleVersion } from "../../src/examples/types.ts"
import { exampleValidator } from "../../src/examples/validator.ts"

const require = createRequire(import.meta.url)
const spectralFormats = require("@stoplight/spectral-formats")
const oracle = require("@stoplight/spectral-rulesets/dist/oas/functions/oasExample").default

const setup = (root: unknown, version: ExampleVersion) => ({ root, version, closed: false, schemas: () => [] })

describe("the plan of a version", () => {
  it("follows oasSchema's dialects and rewrites", () => {
    expect(planFor(setup({}, "oas2")).plan).toEqual({ dialect: "draft4", nullable: true, oas2: true })
    expect(planFor(setup({}, "oas3_0")).plan).toEqual({ dialect: "draft4", nullable: true, oas2: false })
    const declared = { jsonSchemaDialect: "http://json-schema.org/draft-07/schema#" }
    expect(planFor(setup(declared, "oas3_1")).dialect).toBe("draft7")
    expect(planFor(setup({ jsonSchemaDialect: "x" }, "oas3_2")).dialect).toBe("draft2020-12")
    expect(planFor(setup({ jsonSchemaDialect: 5 }, "oas3_1")).plan.nullable).toBe(false)
    expect(planFor(setup(1, "oas3_1")).raw).toEqual({})
  })
})

const results = (
  root: object,
  version: ExampleVersion,
  kind: "oas:Schema" | "oas:MediaType",
  at: string[],
): string[] => {
  let value: unknown = root
  for (const key of at) value = (value as Record<string, unknown>)[key]
  return exampleValidator(root, { semantics: "spectral", version })
    .validateSite(kind, value, at, null)
    .map((r) => `${r.path.join("/")} ${r.message}`)
}

const spectral = (root: object, formats: string[], options: object, at: string[]): string[] => {
  let value: unknown = root
  for (const key of at) value = (value as Record<string, unknown>)[key]
  const document = { formats: new Set(formats.map((name) => spectralFormats[name])), data: root }
  const context = { document, documentInventory: {}, rule: { resolved: true }, path: at }
  return (oracle(value, options, context) as { message: string; path: string[] }[]).map(
    (r) => `${r.path.join("/")} ${r.message}`,
  )
}

const item = (schema: string, value: unknown, at: string): ExampleItem => ({
  schema,
  value,
  at: [at],
  scope: null,
  member: "example",
})

describe("a site as one oasExample call", () => {
  const bad = { type: "string", minimum: "x", example: 1, default: 2 }
  const media = { schema: { type: "string", minimum: "x" }, examples: { a: { value: 1 }, b: {}, c: { value: 2 } } }

  it("checks the meta-schema on the first compile only, and on every value in OpenAPI 2.0", () => {
    const oas3 = { openapi: "3.0.3", components: { schemas: { Bad: bad }, requestBodies: { B: media } } }
    const schema = { schemaField: "$", oasVersion: 3, type: "schema" }
    const at = ["components", "schemas", "Bad"]
    expect(results(oas3, "oas3_0", "oas:Schema", at)).toEqual(spectral(oas3, ["oas3", "oas3_0"], schema, at))
    const mediaAt = ["components", "requestBodies", "B"]
    const mediaOptions = { schemaField: "schema", oasVersion: 3, type: "media" }
    expect(results(oas3, "oas3_0", "oas:MediaType", mediaAt)).toEqual(
      spectral(oas3, ["oas3", "oas3_0"], mediaOptions, mediaAt),
    )
    const oas2 = { swagger: "2.0", definitions: { Bad: bad } }
    const at2 = ["definitions", "Bad"]
    expect(results(oas2, "oas2", "oas:Schema", at2)).toEqual(
      spectral(oas2, ["oas2"], { ...schema, oasVersion: 2 }, at2),
    )
  })

  it("validates a site's items with the schema and scope of the first; unknown schemas give nothing", () => {
    const root = { components: { schemas: { A: bad, B: { type: "integer" } } } }
    const items = [item("/components/schemas/A", 1, "a"), item("/components/schemas/B", { $ref: "#/nope" }, "b")]
    expect(spectralSite(setup(root, "oas3_0"), items).map((r) => `${r.path.join("/")} ${r.message}`)).toEqual([
      "a schema is invalid: data/minimum must be number",
      'b #{{print("property")}}must exist',
    ])
    expect(spectralSite(setup(root, "oas3_0"), [item("/nope", 1, "c")])).toEqual([])
    expect(spectralSite(setup(root, "oas3_0"), [])).toEqual([])
  })
})
