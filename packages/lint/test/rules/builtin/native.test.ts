import { describe, expect, it } from "vite-plus/test"
import type { NativeRule } from "../../../src/core/index.ts"
import type { NativeRuleImplementation, NativeRuleRequest } from "../../../src/rules/native/index.ts"
import { explicitSettings } from "../../../src/rules/catalog/cells.ts"
import { loadCatalog } from "../../../src/rules/catalog/load.ts"
import type { Dialect, ImplementationRequest, Version } from "../../../src/rules/catalog/types.ts"
import { loadNativeImplementations, nativeImplementation } from "../../../src/rules/builtin/native.ts"

const catalog = await loadCatalog(["api"])

const rule = (families: NativeRule["families"]): NativeRule => ({
  type: "native",
  name: "r",
  description: null,
  message: null,
  severity: 1,
  recommended: true,
  formats: null,
  documentationUrl: null,
  on: [],
  needs: "raw",
  options: {},
  families,
})

/** An implementation that records its requests and gives a rule of `families`. */
const recording = (
  families: NativeRule["families"],
  extra: Partial<NativeRuleImplementation> = {},
): { implementation: NativeRuleImplementation; requests: NativeRuleRequest[] } => {
  const requests: NativeRuleRequest[] = []
  const implementation: NativeRuleImplementation = {
    profiles: ["native", "redocly"],
    defaults: {},
    pins: { vacuum: { pinned: true, scope: "root" } },
    create: (request) => {
      requests.push(request)
      return rule(families)
    },
    ...extra,
  }
  return { implementation, requests }
}

/** The request of the first group an id written in `dialect` gives. */
const requestOf = (dialect: Dialect, id: string, options: Record<string, unknown> = {}): ImplementationRequest => {
  const settings = explicitSettings(catalog, dialect, id, { severity: "error", options, layer: "test" }) ?? []
  const [first] = settings
  if (first === undefined) throw new Error(`no settings for ${id}`)
  const ofRule = settings.filter((item) => item.cell.rule === first.cell.rule)
  const versions = [...new Set(ofRule.map((item) => item.cell.version))]
  const facets = [...new Set(ofRule.map((item) => item.cell.facet))]
  return { rule: catalog.rules.get(first.cell.rule)!, setting: first.setting, versions, facets }
}

const versionsOf = (pieces: readonly { readonly versions: readonly Version[] }[]): Version[][] =>
  pieces.map((piece) => [...piece.versions])

describe("nativeImplementation", () => {
  it("serves Redocly- and native-profile settings for the versions of the rule's families", () => {
    const { implementation, requests } = recording(["openapi"])
    const provider = nativeImplementation({ "info-contact": [implementation] })
    expect(versionsOf(provider(requestOf("redocly", "info-contact")))).toEqual([["oas2", "oas3_0", "oas3_1", "oas3_2"]])
    expect(requests[0]).toEqual({
      profile: "redocly",
      options: {},
      facets: [null],
      alias: "info-contact",
      // the document schemas the ports of Spectral's document-schema checks load (stage T3)
      schemas: { asyncApi: expect.any(Function), arazzo: expect.any(Function) },
    })
    // a null family list covers every version of the request
    const all = nativeImplementation({ "info-contact": [recording(null).implementation] })
    expect(versionsOf(all(requestOf("native", "info-contact")))).toEqual([
      ["oas2", "oas3_0", "oas3_1", "oas3_2", "async2", "async3"],
    ])
  })

  it("names the Spectral rules a port replaces", () => {
    const { implementation } = recording(["openapi"], { replaces: ["oas3-schema"] })
    const [piece] = nativeImplementation({ "info-contact": [implementation] })(requestOf("native", "info-contact"))
    expect(piece?.replaces).toEqual(["oas3-schema"])
  })

  it("leaves Spectral-profile settings, other rules and unserved profiles to other providers", () => {
    const { implementation, requests } = recording(["openapi"], { profiles: ["redocly"] })
    const provider = nativeImplementation({ "info-contact": [implementation] })
    expect(provider(requestOf("spectral", "info-contact"))).toEqual([])
    expect(provider(requestOf("native", "info-contact"))).toEqual([])
    expect(provider(requestOf("native", "info-license"))).toEqual([])
    expect(nativeImplementation({})(requestOf("native", "info-contact"))).toEqual([])
    expect(requests).toEqual([])
  })

  it("skips an implementation whose families the request does not have", () => {
    const { implementation, requests } = recording(["asyncapi"], { families: ["asyncapi"] })
    const provider = nativeImplementation({ "operation-summary": [implementation] })
    expect(provider(requestOf("redocly", "operation-summary"))).toEqual([])
    expect(requests).toEqual([])
    // created, but its rule's families meet none of the versions
    const late = nativeImplementation({ "operation-summary": [recording(["arazzo"]).implementation] })
    expect(late(requestOf("redocly", "operation-summary"))).toEqual([])
  })

  it("runs a vendor's alias under the native profile with the vendor's pins under the written options", () => {
    const { implementation, requests } = recording(["openapi"])
    const provider = nativeImplementation({ "tag-description": [implementation] })
    provider(requestOf("vacuum", "tag-description", { scope: "all" }))
    expect(requests[0]?.options).toEqual({ pinned: true, scope: "all" })
  })

  it("gives one IR rule per implementation of a rule with checks in two groups, each for its families", () => {
    const oas = recording(["openapi"]).implementation
    const aas = recording(["asyncapi"]).implementation
    const provider = nativeImplementation({ "info-contact": [oas, aas] })
    expect(versionsOf(provider(requestOf("native", "info-contact")))).toEqual([
      ["oas2", "oas3_0", "oas3_1", "oas3_2"],
      ["async2", "async3"],
    ])
  })
})

describe("loadNativeImplementations", () => {
  it("loads the native rule ports once, with parser-js's rules", async () => {
    const first = loadNativeImplementations()
    expect(loadNativeImplementations()).toBe(first)
    const [native] = await first
    const pieces = native?.(requestOf("redocly", "security-defined")) ?? []
    expect(pieces.map((piece) => [piece.rule.type, piece.versions.length])).toEqual([["native", 6]])
  })
})
