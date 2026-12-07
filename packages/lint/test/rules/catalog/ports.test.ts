// Native ports in the place of the Spectral rules they replace (`compile.ts` `withPorts`, stage T3).

import type { NativeRule } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { fixtureCatalog, fixtureRulesets } from "../catalog-fixture.ts"
import { explicitSettings } from "../../../src/rules/catalog/cells.ts"
import { compileCatalog } from "../../../src/rules/catalog/compile.ts"
import { spectralImplementation } from "../../../src/rules/catalog/spectral.ts"
import type { ImplementationProvider, Version } from "../../../src/rules/catalog/types.ts"

const catalog = fixtureCatalog()
const spectral = spectralImplementation(fixtureRulesets())

const port: NativeRule = {
  type: "native",
  name: "port",
  description: null,
  message: null,
  severity: 1,
  recommended: true,
  formats: null,
  documentationUrl: null,
  on: [],
  needs: "raw",
  options: {},
  families: null,
}

/** A native provider that gives the port for `versions`, replacing `replaces`. */
const ported =
  (replaces: readonly string[], versions: readonly Version[]): ImplementationProvider =>
  (request) => {
    const served = versions.filter((version) => request.versions.includes(version))
    return served.length === 0 ? [] : [{ rule: port, versions: served, replaces }]
  }

const compile = (provider: ImplementationProvider) =>
  compileCatalog({
    catalog,
    settings: explicitSettings(catalog, "spectral", "tag-description", { severity: "warn", layer: "file" }) ?? [],
    implementations: [provider, spectral],
  }).ruleset.rules

describe("a native port", () => {
  it("takes the Spectral rule's place, name, texts and formats, for the versions both serve", () => {
    const spectralOnly = compileCatalog({
      catalog,
      settings: explicitSettings(catalog, "spectral", "tag-description", { severity: "warn", layer: "file" }) ?? [],
      implementations: [spectral],
    }).ruleset.rules
    const rules = compile(ported(["tag-description"], ["oas3_0", "oas3_1"]))
    // the port first, in the Spectral rule's place, then the Spectral rule for the versions the port does not serve
    expect(Object.keys(rules)).toEqual([...Object.keys(spectralOnly), "tag-description#2"])
    const name = Object.keys(spectralOnly)[0] ?? ""
    const replaced = rules[name]
    const original = spectralOnly[name]
    expect(replaced?.type).toBe("native")
    expect([replaced?.description, replaced?.message, replaced?.documentationUrl]).toEqual([
      original?.description,
      original?.message,
      original?.documentationUrl,
    ])
    // the versions the port does not serve stay the Spectral rule's
    expect(Object.values(rules).filter((rule) => rule.type === "spectral").length).toBeGreaterThan(0)
    // a port in a Spectral rule's place keeps the Spectral rule's location conventions
    expect(replaced?.locations).toBeUndefined()
  })

  it("is a rule of its own where it replaces no rule the providers give, or shares no version with it", () => {
    const spectralRules = Object.values(compile(ported(["none"], []))).length
    for (const provider of [ported(["none"], ["oas3_0"]), ported(["asyncapi-tag-description"], ["oas2"])]) {
      const rules = Object.values(compile(provider))
      expect(rules.filter((rule) => rule.type === "native")).toHaveLength(1)
      expect(rules.filter((rule) => rule.type === "spectral")).toHaveLength(spectralRules)
    }
  })
})
