import type { Ruleset } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import type { LoaderIO } from "../../../src/config/io.ts"
import { loadRuleset } from "../../../src/config/load.ts"

const memory = (files: Readonly<Record<string, string>>): Partial<LoaderIO> => ({
  readFile: (file) =>
    files[file] === undefined ? Promise.reject(new Error(`ENOENT: ${file}`)) : Promise.resolve(files[file] ?? ""),
  listDirectory: () => Promise.resolve(undefined),
})

const load = (config: string, options: Parameters<typeof loadRuleset>[1] = {}) =>
  loadRuleset("/p/aspec-lint.yaml", { io: memory({ "/p/aspec-lint.yaml": config }), ...options })

const enabled = (ruleset: Ruleset): Set<string | undefined> =>
  new Set(
    Object.values(ruleset.rules)
      .filter((rule) => rule.enabled !== false)
      .map((rule) => rule.canonical),
  )

describe("aspec-lint.yaml extending the native presets", () => {
  it("extends aspec:recommended and changes its rules by canonical id", async () => {
    const loaded = await load(
      "extends: aspec:recommended\nrules:\n  operation-summary: off\n  tags-alphabetical: error\n",
    )
    const rules = loaded.ruleset.rules
    // the 105 API rules and the 11 spec-level GraphQL rules (TR-43)
    expect(enabled(loaded.ruleset).size).toBe(105 + 11)
    expect(rules["operation-summary"]?.enabled).toBe(false)
    expect(rules["tags-alphabetical"]).toMatchObject({ enabled: true, severity: 0, code: "tags-alphabetical" })
    expect(rules["operation-tags"]).toMatchObject({ enabled: true, severity: 1, canonical: "operation-tags" })
  })

  it("takes Spectral's extends modes and aspec:all", async () => {
    // the 138 API rules and graphql-eslint's 33 schema rules
    expect(enabled((await load("extends: [[aspec:recommended, all]]\n")).ruleset).size).toBe(138 + 33)
    expect(enabled((await load("extends: [[aspec:recommended, off]]\n")).ruleset).size).toBe(0)
    expect(enabled((await load("extends: aspec:all\n")).ruleset).size).toBe(138 + 33)
    expect(enabled((await load("extends: fast-lint:all\n")).ruleset).size).toBe(138 + 33)
  })

  it("uses a given built-in of that name, and rejects unknown built-in names", async () => {
    const given: Ruleset = {
      rules: {},
      formats: [],
      parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
      locationOverrides: [],
    }
    const loaded = await load("extends: aspec:recommended\n", { builtins: { "aspec:recommended": given } })
    expect(Object.keys(loaded.ruleset.rules)).toEqual([])
    await expect(load("extends: fast-lint:nothing\n")).rejects.toThrow("Invalid aspec lint configuration")
  })
})
