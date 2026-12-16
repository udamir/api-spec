import { describe, expect, it } from "vite-plus/test"
import { loadRuleset, settingEntries } from "../../src/config/load.ts"

const memory = (files: Readonly<Record<string, string>>) => ({
  readFile: (file: string) =>
    files[file] === undefined ? Promise.reject(new Error(`ENOENT: ${file}`)) : Promise.resolve(files[file] ?? ""),
})

describe("loadRuleset", () => {
  it("loads an aspec lint configuration and lists the entries that set rules", async () => {
    const loaded = await loadRuleset("/p/aspec-lint.yaml", {
      io: memory({
        "/p/aspec-lint.yaml": "rules:\n  r:\n    on: Operation\n    then: { field: summary, truthy: true }\n",
      }),
    })
    expect(loaded.source).toBe("/p/aspec-lint.yaml")
    expect(Object.keys(loaded.ruleset.rules)).toEqual(["r"])
    expect(await settingEntries(loaded)).toEqual([
      { defines: true, file: "/p/aspec-lint.yaml", path: ["rules", "r"], rule: "r", scoped: false },
    ])
  })

  it("rejects the configurations of other tools and remote files", async () => {
    for (const file of ["/p/.spectral.yaml", "/p/redocly.yaml", "/p/buf.yaml"])
      await expect(loadRuleset(file)).rejects.toMatchObject({
        code: "ruleset-invalid",
        message: `${file} is not an aspec lint configuration (aspec-lint.yaml, aspec-lint.json, aspec.yaml); another tool's configuration runs through that tool`,
      })
    await expect(loadRuleset("https://example.com/aspec-lint.yaml")).rejects.toMatchObject({
      code: "ruleset-invalid",
      message: "https://example.com/aspec-lint.yaml: remote configurations are not read; pass a local file",
    })
  })

  it("lists no setting entries for a ruleset that is not a native configuration", async () => {
    const loaded = {
      source: null,
      files: [],
      hasOverrides: false,
      ruleset: { rules: {} },
      forSource: () => ({ rules: {} }),
    }
    expect(await settingEntries(loaded as never)).toBeUndefined()
  })
})
