import { ALL_FORMATS, detectFormats } from "../../src/model/index.ts"
import { asyncApiFunctions, coreFunctions, oasFunctions, sharedFunctions } from "../../src/rules/functions.ts"
import { describe, expect, it } from "vite-plus/test"
import {
  asyncApiRuleset,
  builtinFunctions,
  builtinRulesets,
  documentSchemaFunctions,
  FORMAT_WORLDS,
  oasRuleset,
  protoapiRuleset,
} from "../../src/rules/index.ts"
import { loadAsyncApiSpecs, loadOasSchemas } from "../../src/rules/builtin/schemas.ts"

describe("builtinRulesets", () => {
  it("holds the built-in rulesets by their extends name", () => {
    expect(Object.keys(builtinRulesets)).toEqual([
      "spectral:oas",
      "spectral:asyncapi",
      "spectral:arazzo",
      "aspec:protoapi",
    ])
    expect(builtinRulesets["spectral:oas"]).toBe(builtinRulesets["spectral:oas"])
    expect(Object.keys(builtinRulesets["spectral:oas"]?.rules ?? {})).toEqual(Object.keys(oasRuleset.rules))
    expect(Object.keys(builtinRulesets["spectral:asyncapi"]?.rules ?? {})).toEqual(Object.keys(asyncApiRuleset.rules))
    expect(builtinRulesets["spectral:oas"]?.rules["operation-tags"]).toEqual({
      ...oasRuleset.rules["operation-tags"],
      code: "operation-tags",
      canonical: "operation-tags",
    })
    expect(builtinRulesets["aspec:protoapi"]).toBe(protoapiRuleset)
    expect(Object.isFrozen(builtinRulesets)).toBe(true)
    expect(Object.keys(oasRuleset.rules)).toHaveLength(57)
    expect(Object.keys(asyncApiRuleset.rules)).toHaveLength(55)
    expect(oasRuleset.definition?.aliases).toBe(oasRuleset.aliases)
  })

  it("names every function of the registries", () => {
    expect(Object.keys(builtinFunctions).sort()).toEqual(
      [
        ...Object.keys(coreFunctions),
        ...Object.keys(oasFunctions),
        ...Object.keys(sharedFunctions),
        ...Object.keys(asyncApiFunctions),
        "oasDocumentSchema",
        "asyncApiDocumentSchema",
        "asyncApiPayloadValidation",
      ].sort(),
    )
    expect(documentSchemaFunctions["oasDocumentSchema"]?.name).toBe("oasDocumentSchema")
    expect(documentSchemaFunctions["asyncApiDocumentSchema"]?.name).toBe("")
    expect(() => documentSchemaFunctions["asyncApiDocumentSchema"]?.validator?.({ resolved: "yes" })).toThrow()
  })
})

describe("FORMAT_WORLDS", () => {
  const samples = [
    { swagger: "2.0" },
    { openapi: "3.0.3" },
    { openapi: "3.1.0" },
    { openapi: "3.2.0" },
    { openapi: "3.3.0" },
    ...["2.0.0", "2.1.0", "2.2.0", "2.3.0", "2.4.0", "2.5.0", "2.6.0", "2.7.0"].map((asyncapi) => ({ asyncapi })),
    { asyncapi: "3.0.0" },
    { asyncapi: "3.1.0" },
    { asyncapi: "3.2.0" },
    { arazzo: "1.0.1" },
    { protoapi: "0.1" },
    {},
  ]

  it("are the format sets src/model detects", () => {
    expect(samples.map((sample) => [...detectFormats(sample, ALL_FORMATS)])).toEqual(FORMAT_WORLDS)
  })
})

describe("document schemas", () => {
  it("load Spectral's OpenAPI schemas and @asyncapi/specs", async () => {
    const oas = await loadOasSchemas()
    expect(Reflect.get(oas.oas2_0, "$id")).toBe("http://swagger.io/v2/schema.json#")
    expect(oas.references?.map((schema) => Reflect.get(schema, "$id"))).toHaveLength(7)
    expect(Object.keys(await loadAsyncApiSpecs())).toEqual([
      "2.0.0",
      "2.1.0",
      "2.2.0",
      "2.3.0",
      "2.4.0",
      "2.5.0",
      "2.6.0",
      "3.0.0",
      "3.1.0",
    ])
  })
})
