import { describe, expect, it } from "vite-plus/test"
import { defaultSeverity, toRuleDefinition } from "../../../src/native/catalog/define.ts"
import { FAMILY_VERSIONS, formatsOf } from "../../../src/native/catalog/families.ts"
import { infoDescription, variant } from "../support/fixtures.ts"

describe("defineNativeRule and the tree rule of a spec", () => {
  it("gives errors for the specification, references and security, else warnings", () => {
    expect(defaultSeverity(variant({ category: "spec" }))).toBe("error")
    expect(defaultSeverity(variant({ category: "refs" }))).toBe("error")
    expect(defaultSeverity(variant({ category: "security" }))).toBe("error")
    expect(defaultSeverity(variant({ category: "design", pack: "security" }))).toBe("error")
    expect(defaultSeverity(infoDescription)).toBe("warn")
  })

  it("builds the tree rule from the spec's members", () => {
    expect(toRuleDefinition(infoDescription)).toMatchObject({
      id: "info-description-sample",
      severity: "warn",
      description: "The API has a description",
      families: ["openapi", "asyncapi"],
      options: { defaults: { allowEmpty: false } },
    })
    expect(toRuleDefinition(variant({ versions: ["oas3_1"] }), "error")).toMatchObject({
      severity: "error",
      versions: ["oas3_1"],
    })
    expect("versions" in toRuleDefinition(infoDescription)).toBe(false)
  })
})

describe("families", () => {
  it("lists the catalog versions of every family", () => {
    expect(FAMILY_VERSIONS).toMatchObject({
      openapi: ["oas2", "oas3_0", "oas3_1", "oas3_2"],
      asyncapi: ["async2", "async3"],
      arazzo: ["arazzo1"],
      graphapi: ["graphapi"],
      protoapi: ["protoapi"],
    })
  })

  it("gives the formats of families in catalog order", () => {
    expect(formatsOf(["arazzo", "openapi", "soap"]).map((format) => format.displayName)).toEqual([
      "OpenAPI 2.0",
      "OpenAPI 3.x",
      "Arazzo 1.x",
    ])
  })
})
