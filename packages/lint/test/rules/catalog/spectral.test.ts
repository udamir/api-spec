import { describe, expect, it } from "vite-plus/test"
import { fixtureCatalog, fixtureRulesets } from "../catalog-fixture.ts"
import { resolveRuleId } from "../../../src/rules/catalog/aliases.ts"
import { targetSetting } from "../../../src/rules/catalog/cells.ts"
import { spectralImplementation } from "../../../src/rules/catalog/spectral.ts"
import type { Dialect, Setting, Version } from "../../../src/rules/catalog/types.ts"

const catalog = fixtureCatalog()
const provider = spectralImplementation(fixtureRulesets())

const request = (dialect: Dialect, id: string, versions: Version[], facets: (string | null)[] = [null]) => {
  const target = resolveRuleId(catalog, dialect, id)?.targets[0]
  if (target === undefined) throw new Error(id)
  const setting = targetSetting(target, { severity: "warn", strength: "explicit", layer: "x" })
  return { rule: target.rule, setting, versions, facets }
}
const names = (pieces: ReturnType<typeof provider>) =>
  pieces.map((piece) => `${piece.rule.name}@${piece.versions.join(",")}`)

describe("spectralImplementation", () => {
  it("gives the Spectral rule of each Spectral alias that meets the request", () => {
    expect(names(provider(request("spectral", "tag-description", ["oas2", "async2"])))).toEqual([
      "tag-description@oas2",
      "asyncapi-tag-description@async2",
    ])
    expect(names(provider(request("spectral", "path-params", ["oas2"], ["unused"])))).toEqual(["path-params@oas2"])
    expect(names(provider(request("spectral", "path-params", ["oas2"], ["nothing"])))).toEqual([])
  })

  it("serves the native profile of Spectral-only rules, never the Redocly profile", () => {
    expect(names(provider(request("native", "spectral-only", ["oas2"])))).toEqual(["dup@oas2"])
    expect(names(provider(request("native", "tag-description", ["oas2"])))).toEqual([])
    expect(names(provider(request("redocly", "tag-description", ["oas2"])))).toEqual([])
  })

  it("serves the native variant that is Spectral's check (document-schema's JSON Schemas)", () => {
    const base = request("native", "spectral-only", ["oas2"])
    const rule = { ...base.rule, id: "document-schema", implementations: { spectral: true, native: "write" as const } }
    const at = (options: Record<string, unknown>, vendor: Setting["origin"]["vendor"] = "aspec") =>
      names(
        provider({ ...base, rule, setting: { ...base.setting, options, origin: { ...base.setting.origin, vendor } } }),
      )
    expect(at({})).toEqual(["dup@oas2"])
    expect(at({ validator: "type-tree" })).toEqual([])
    expect(at({}, "redocly")).toEqual([])
    expect(at({ validator: "json-schema" }, "redocly")).toEqual(["dup@oas2"])
    expect(names(provider({ ...base, rule: { ...rule, id: "other" } }))).toEqual([])
  })
})
