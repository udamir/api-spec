// What the command line's Redocly dialect reads from the library: the `apis` alias of a document, the compat notes of
// built-in presets, and results with design 13's members crossing the cache and worker boundary.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { asLoaded, builtinRuleset, defaultRulesetNotes } from "../../src/linter/builtin.ts"
import { redoclyApiAlias } from "../../src/linter/redocly-apis.ts"
import { toResults } from "../../src/linter/wire.ts"

const base = mkdtempSync(join(tmpdir(), "fast-lint-redocly-dialect-"))
afterAll(() => rmSync(base, { recursive: true, force: true }))

describe("redoclyApiAlias", () => {
  it("names the api whose root is the document", async () => {
    const config = join(base, "redocly.yaml")
    writeFileSync(config, "apis:\n  main:\n    root: ./openapi.yaml\n  other: {}\n")
    expect(await redoclyApiAlias(config, join(base, "openapi.yaml"))).toBe("main")
    expect(await redoclyApiAlias(config, join(base, "x.yaml"))).toBeUndefined()
    writeFileSync(join(base, "plain.yaml"), "rules: {}\n")
    expect(await redoclyApiAlias(join(base, "plain.yaml"), join(base, "openapi.yaml"))).toBeUndefined()
    expect(await redoclyApiAlias(join(base, "missing.yaml"), join(base, "openapi.yaml"))).toBeUndefined()
  })
})

describe("compat notes of built-in presets", () => {
  it("carries a preset's notes through asLoaded", async () => {
    const preset = await builtinRuleset("spectral:oas", "redocly")
    expect(asLoaded(preset).notes?.length).toBeGreaterThan(0)
    expect(asLoaded(await builtinRuleset("spectral:oas")).notes).toBeUndefined()
  })

  it("gives the notes of the default ruleset when its rules ran", async () => {
    const preset = await builtinRuleset("aspec:recommended", "redocly")
    const rules = Object.values(preset.rules).map((rule) => ({
      name: rule.code ?? rule.name,
      description: undefined,
      documentationUrl: undefined,
      severity: 1,
      enabled: true,
    }))
    const notes = await defaultRulesetNotes("redocly", rules)
    expect(notes.length).toBeGreaterThan(0)
    expect(notes.every((note) => note.includes("redocly"))).toBe(true)
    expect(await defaultRulesetNotes("redocly", [])).toEqual([])
    expect(await defaultRulesetNotes("auto", rules)).toEqual([])
    // under spectral, the rules without a Spectral alias keep the native profile
    expect(
      (await defaultRulesetNotes("spectral", rules)).some((note) => note.includes("no spectral implementation")),
    ).toBe(true)
  })
})

describe("results with design 13's members", () => {
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }
  const result = { code: "a", message: "m", path: ["x", 0], severity: 1, range, pointer: "/x/0" }
  const place = { source: "/a.yaml", path: ["y"], range, onKey: true, message: "here" }

  it("cross the boundary with onKey, from, related, suggest and canonical", () => {
    const rich = [
      { ...result, onKey: true, from: place, related: [place, { path: [], range }], suggest: ["b"], canonical: "c" },
    ]
    expect(toResults(rich)).toBe(rich)
  })

  it("are rejected when those members have another shape", () => {
    for (const extra of [
      { onKey: "yes" },
      { canonical: 1 },
      { suggest: [{}] },
      { from: { path: [], range, extra: 1 } },
      { from: { path: [], range, onKey: 1 } },
      { related: {} },
      { related: [{ path: "x", range }] },
    ])
      expect(toResults([{ ...result, ...extra }])).toBeUndefined()
  })
})

describe("a Redocly configuration's skipped nodes", () => {
  const document = "openapi: 3.0.3\ninfo:\n  title: t\n  version: 1\npaths: {}\n"

  it("drop what Redocly does not run on a node with a field of the wrong type (D-108)", async () => {
    const config = join(base, "skip.yaml")
    writeFileSync(join(base, "redocly.yaml"), "extends: []\nrules:\n  struct: error\n  info-license: warn\n")
    writeFileSync(config, document)
    const { lint } = await import("../../src/linter/lint.ts")
    const codes = async (input: Parameters<typeof lint>[0]): Promise<string[]> =>
      (await lint(input, { ruleset: join(base, "redocly.yaml") })).map((item) => item.code)
    expect(await codes(config)).toEqual(["struct"])
    // a text without a source keeps every result
    expect(await codes({ text: document })).toEqual(["info-license", "struct"])
    writeFileSync(join(base, "redocly.yaml"), "extends: []\nrules:\n  info-license: warn\n")
    expect(await codes(config)).toEqual(["info-license"])
  })
})
