import { describe, expect, it } from "vite-plus/test"
import { buildCatalog, checkSpecs, loadNativeCatalog } from "../../../src/native/catalog/registry.ts"
import { infoDescription, variant } from "../support/fixtures.ts"

describe("checkSpecs", () => {
  it("accepts a valid spec", () => {
    expect(checkSpecs([infoDescription])).toEqual([])
  })

  it("checks ids, families, versions and summaries", () => {
    expect(checkSpecs([variant({ id: "Info" })])).toEqual([
      '"Info" has an id that is not kebab-case <subject>-<predicate>',
    ])
    expect(checkSpecs([variant({ id: "info" })])).toEqual([
      '"info" has an id that is not kebab-case <subject>-<predicate>',
    ])
    expect(
      checkSpecs([
        variant({
          families: [],
          examples: [infoDescription.examples[1]!, { ...infoDescription.examples[0]!, family: "openapi" }],
        }),
      ]),
    ).toEqual([
      '"info-description-sample" names no family',
      '"info-description-sample" has an example of the family "openapi" it does not run on',
    ])
    expect(checkSpecs([variant({ families: ["openapi", "soap"], versions: ["oas3_1", "async2"] })])).toEqual([
      '"info-description-sample" names the unknown family "soap"',
      '"info-description-sample" names the version "async2" outside its families',
    ])
    for (const summary of ["", "Two\nlines", "Ends with a period."])
      expect(checkSpecs([variant({ summary })])).toEqual([
        '"info-description-sample" has a summary that is not one line',
      ])
  })

  it("checks option declarations", () => {
    const options = { strict: { type: "boolean", default: true, summary: "Strict" } } as const
    expect(checkSpecs([variant({ options })])).toEqual([
      '"info-description-sample" boolean option "strict" does not default to false',
    ])
  })

  it("checks message templates against the style guide", () => {
    const rule = { messages: { a: "fine message", b: "Ok" } }
    expect(checkSpecs([variant({ rule })])).toEqual([
      '"info-description-sample" message "a" does not start with a capital letter, a digit or a quoted name',
    ])
    expect(checkSpecs([variant({ rule: {} })])).toEqual([])
  })

  it("checks examples of both kinds", () => {
    expect(checkSpecs([variant({ examples: [] })])).toEqual([
      '"info-description-sample" has no invalid example',
      '"info-description-sample" has no valid example',
    ])
  })

  it("lets an id have several specs with disjoint families, the same category and summary", () => {
    const openapi = variant({ families: ["openapi"] })
    const asyncapi = variant({ families: ["asyncapi"] })
    expect(checkSpecs([openapi, asyncapi])).toEqual([])
    expect(checkSpecs([openapi, variant({ families: ["openapi"], category: "design", summary: "Other" })])).toEqual([
      '"info-description-sample" is defined twice for a family',
      '"info-description-sample" has another category than its other definition',
      '"info-description-sample" has another summary than its other definition',
    ])
  })
})

describe("buildCatalog", () => {
  it("sorts specs by id and first family and finds them by id", () => {
    const b = variant({ id: "z-rule" })
    const asyncapi = variant({ families: ["asyncapi"] })
    const openapi = variant({ families: ["openapi"] })
    const noFamily = { ...variant({ id: "a-rule" }), families: [] }
    const catalog = buildCatalog([b, openapi, asyncapi])
    expect(catalog.specs).toEqual([asyncapi, openapi, b])
    expect(catalog.byId("info-description-sample")).toEqual([asyncapi, openapi])
    expect(catalog.byId("nothing")).toEqual([])
    expect(() => buildCatalog([noFamily])).toThrow('The native rule catalog is invalid:\n"a-rule" names no family')
  })

  it("orders specs of one id whose first families tie", () => {
    const one = variant({ families: ["openapi"] })
    const catalog = buildCatalog([one, variant({ id: "a-rule", families: ["openapi"] })])
    expect(catalog.specs.map((spec) => spec.id)).toEqual(["a-rule", "info-description-sample"])
  })
})

describe("loadNativeCatalog", () => {
  it("loads every format folder once", async () => {
    const catalog = await loadNativeCatalog()
    expect(await loadNativeCatalog()).toBe(catalog)
    expect(checkSpecs(catalog.specs)).toEqual([])
  })
})
