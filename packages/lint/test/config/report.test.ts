import { describe, expect, it } from "vite-plus/test"
import type { LoadedRuleset } from "../../src/config/loaded.ts"
import { describeConfiguration } from "../../src/config/report.ts"
import type { Ruleset } from "../../src/core/index.ts"

describe("describeConfiguration", () => {
  it("describes a loaded ruleset that is no configuration file: no settings, custom rules or tools", async () => {
    const ruleset = { rules: {}, formats: [] } as unknown as Ruleset
    const loaded: LoadedRuleset = { source: null, files: [], hasOverrides: false, ruleset, forSource: () => ruleset }
    expect(await describeConfiguration(loaded)).toEqual({ file: null, files: [], rules: [], custom: [], tools: [] })
    const tools = [{ tool: "spectral", origin: "/p/aspec-lint.yaml", extends: [] }] as const
    expect((await describeConfiguration({ ...loaded, tools })).tools).toEqual(["/p/aspec-lint.yaml"])
  })
})
