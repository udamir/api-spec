import { describe, expect, it } from "vite-plus/test"
import { ruleDocs } from "../../../src/native/catalog/docs.ts"
import { buildCatalog, type NativeCatalog } from "../../../src/native/catalog/registry.ts"
import type { NativeRuleSpec } from "../../../src/native/catalog/types.ts"
import { infoDescription, variant } from "../support/fixtures.ts"

const { options: _options, ...withoutOptions } = variant({ id: "other-rule", pack: "security" })

describe("ruleDocs", () => {
  it("merges the specs of an id into one page", () => {
    const openapi = variant({ families: ["openapi"], versions: ["oas3_1"] })
    const asyncapi = variant({
      families: ["asyncapi"],
      options: {
        zeta: { type: "string", default: "", summary: "Z" },
        allowEmpty: { type: "boolean", default: false, summary: "Other" },
      },
      examples: [{ ...infoDescription.examples[0]!, family: "asyncapi" }, infoDescription.examples[1]!],
    })
    const docs = ruleDocs(buildCatalog([asyncapi, openapi, withoutOptions]))
    expect(docs.map((doc) => doc.id)).toEqual(["info-description-sample", "other-rule"])
    const [first, second] = docs
    expect(first).toMatchObject({
      category: "docs",
      summary: "The API has a description",
      pack: undefined,
      families: ["openapi", "asyncapi"],
      versions: ["async2", "async3", "oas3_1"],
      presets: ["recommended", "all"],
    })
    expect(first?.options.map((option) => [option.name, option.summary])).toEqual([
      ["allowEmpty", "Other"],
      ["zeta", "Z"],
    ])
    expect(first?.examples.map((example) => example.family)).toEqual(["asyncapi", "asyncapi", "openapi", "openapi"])
    expect(second).toMatchObject({ pack: "security", presets: ["security"], versions: expect.any(Array) })
  })

  it("reads catalogs it did not check", () => {
    const loose: NativeRuleSpec = { ...infoDescription, families: ["soap"] }
    const empty: NativeRuleSpec = { ...infoDescription, id: "empty-families", families: [] }
    const catalog: NativeCatalog = {
      specs: [loose, empty, { ...infoDescription, id: "listed-only" }],
      byId: (id) => [loose, empty].filter((spec) => spec.id === id),
    }
    const docs = ruleDocs(catalog)
    expect(docs.map((doc) => [doc.id, doc.versions])).toEqual([
      ["info-description-sample", []],
      ["empty-families", []],
    ])
    expect(docs[1]?.examples.map((example) => example.family)).toEqual(["", ""])
  })
})
