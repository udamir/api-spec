// The example validator's `spectral` semantics on OpenAPI: the plan per version, a site's items validated as one
// oasExample call (Spectral's meta-schema check on the call's first compile), against spectral-rulesets 1.23.1.

import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { dialectOf } from "../../src/examples/check/checker.ts"
import { presets } from "../../src/examples/presets.ts"
import type { ExampleVersion } from "../../src/examples/types.ts"
import { exampleValidator } from "../../src/examples/validator.ts"

const require = createRequire(import.meta.url)
const spectralFormats = require("@stoplight/spectral-formats")
const oracle = require("@stoplight/spectral-rulesets/dist/oas/functions/oasExample").default

const setup = (root: unknown, version: ExampleVersion) => ({
  root,
  version,
  schemas: () => [],
  parameters: presets.spectral(version),
})

describe("the dialect of a version", () => {
  it("follows oasSchema's dialects and rewrites", () => {
    expect(dialectOf(setup({}, "oas2"))).toBe("draft4")
    expect(presets.spectral("oas2")).toMatchObject({ oas2: true, nullableMessage: true })
    expect(presets.spectral("oas3_0")).toMatchObject({ oas2: false, nullableMessage: true })
    const declared = { jsonSchemaDialect: "http://json-schema.org/draft-07/schema#" }
    expect(dialectOf(setup(declared, "oas3_1"))).toBe("draft7")
    expect(dialectOf(setup({ jsonSchemaDialect: "x" }, "oas3_2"))).toBe("draft2020-12")
    expect(dialectOf(setup({ jsonSchemaDialect: 5 }, "oas3_1"))).toBe("draft2020-12")
    expect(presets.spectral("oas3_1").nullableMessage).toBe(false)
    expect(dialectOf({ ...setup(declared, "oas3_1"), parameters: presets.native("oas3_1") })).toBe("draft2020-12")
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

  it("validates a site's items on the schema of the first; a site without a schema gives nothing", () => {
    const root = {
      openapi: "3.0.3",
      components: { schemas: { A: bad }, parameters: { P: { in: "query", example: 1 } } },
    }
    const validator = exampleValidator(root, { semantics: "spectral", version: "oas3_0" })
    const at = ["components", "parameters", "P"]
    expect(validator.itemsAt("oas:Parameter", root.components.parameters.P, at, "request")).toHaveLength(1)
    expect(validator.validateSite("oas:Parameter", root.components.parameters.P, at, "request")).toEqual([])
    expect(validator.validateSite("oas:Parameter", { schema: {} }, at, "request")).toEqual([])
  })
})
