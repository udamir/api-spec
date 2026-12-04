import { describe, expect, it } from "vite-plus/test"
import { fixtureCatalog, fixtureRulesets } from "../../test/catalog-fixture.ts"
import { resolveRuleId } from "./aliases.ts"
import { targetSetting } from "./cells.ts"
import { spectralImplementation } from "./spectral.ts"
import type { Dialect, Version } from "./types.ts"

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
})
