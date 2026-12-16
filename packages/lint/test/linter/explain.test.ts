import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { builtinRuleset } from "../../src/linter/builtin.ts"
import { explain } from "../../src/linter/explain.ts"
import { asLoaded } from "../../src/linter/index.ts"

let base = ""

const write = (name: string, text: string): string => {
  const file = join(base, name)
  mkdirSync(join(file, ".."), { recursive: true })
  writeFileSync(file, text)
  return file
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-explain-")))
  write(
    "spectral/.spectral.yaml",
    "extends: spectral:oas\nrules:\n  operation-tags: off\n  my-rule:\n    given: $\n    then: { function: truthy }\n",
  )
  write(
    "native/aspec-lint.yaml",
    [
      "extends: aspec:recommended",
      "rules:",
      "  operation-summary: error",
      "  path-segment-casing: { severity: warn, options: { casing: snake } }",
      "  my-rule:",
      "    on: Api",
      "    then: { property: name, defined: true }",
      "overrides:",
      "  - files: ['*.yaml']",
      "    rules: { operation-summary: off }",
      "",
    ].join("\n"),
  )
  write("off/aspec-lint.yaml", "extends: aspec:recommended\nrules:\n  operation-summary: off\n")
  mkdirSync(join(base, "empty"))
})

afterAll(() => rmSync(base, { recursive: true, force: true }))

describe("explain", () => {
  it("explains a rule under the default, aspec:recommended", async () => {
    const explanation = await explain("operation-summary", { cwd: join(base, "empty") })
    expect(explanation.query).toBe("operation-summary")
    expect(explanation.custom).toEqual([])
    const [rule] = explanation.rules
    expect(rule).toMatchObject({
      id: "operation-summary",
      category: "docs",
      pack: null,
      families: ["openapi"],
      presets: ["aspec:recommended", "aspec:all"],
      options: [],
      documentation: "docs/rules/operation-summary.md",
    })
    expect(rule?.configuration).toEqual({
      kind: "default",
      sources: ["aspec:recommended"],
      severity: rule?.severity,
      options: {},
      settings: [],
    })
  })

  it("lists a rule's options with their defaults, off outside the given preset", async () => {
    const [rule] = (await explain("path-segment-casing", { ruleset: "aspec:recommended" })).rules
    expect(rule?.options[0]).toMatchObject({ name: "casing", type: "string", default: "kebab" })
    expect(rule?.options[0]?.values).toContain("snake")
    expect(rule?.configuration).toMatchObject({
      kind: "builtin",
      sources: ["aspec:recommended"],
      severity: "off",
      options: { casing: "kebab" },
    })
    const [all] = (await explain("path-segment-casing", { ruleset: "aspec:all" })).rules
    expect(all?.configuration.severity).not.toBe("off")
    const [plain] = (await explain("operation-summary", { discover: false })).rules
    expect(plain?.options).toEqual([])
    const [none] = (await explain("schema-object-closed", { discover: false })).rules
    expect(none?.options[0]?.values).toEqual(["requests", "all"])
    expect(none?.pack).toBe("security")
  })

  it("takes the configuration file's extends entries and settings, scoped ones too", async () => {
    const file = join(base, "native/aspec-lint.yaml")
    const [rule] = (await explain("operation-summary", { cwd: join(base, "native") })).rules
    expect(rule?.configuration).toMatchObject({ kind: "files", sources: [file], severity: "error" })
    expect(rule?.configuration.settings).toEqual([
      { file, pointer: "/extends", preset: "aspec:recommended", severity: null, options: null, scoped: false },
      { file, pointer: "/rules/operation-summary", preset: null, severity: "error", options: null, scoped: false },
      {
        file,
        pointer: "/overrides/0/rules/operation-summary",
        preset: null,
        severity: "off",
        options: null,
        scoped: true,
      },
    ])
    const [casing] = (await explain("path-segment-casing", { cwd: join(base, "native") })).rules
    expect(casing?.configuration).toMatchObject({ severity: "warn", options: { casing: "snake" } })
    expect(casing?.configuration.settings).toEqual([
      {
        file,
        pointer: "/rules/path-segment-casing",
        preset: null,
        severity: "warn",
        options: { casing: "snake" },
        scoped: false,
      },
    ])
  })

  it("gives off for a rule the configuration turns off, and null for options with any value", async () => {
    const [rule] = (await explain("operation-summary", { cwd: join(base, "off") })).rules
    expect(rule?.configuration.severity).toBe("off")
    const [suffix] = (await explain("enum-zero-value-unspecified", { discover: false })).rules
    expect(suffix?.options[0]).toMatchObject({ name: "suffix", values: null })
  })

  it("explains a given ruleset that is not a configuration file", async () => {
    const ruleset = await builtinRuleset("aspec:spec")
    const [rule] = (await explain("ref-resolvable", { ruleset: asLoaded(ruleset) })).rules
    expect(rule?.configuration).toMatchObject({ kind: "files", severity: "error", settings: [] })
  })

  it("explains a configuration's own rules", async () => {
    const file = join(base, "native/aspec-lint.yaml")
    expect(await explain("my-rule", { cwd: join(base, "native") })).toEqual({
      query: "my-rule",
      rules: [],
      custom: [{ name: "my-rule", layer: file }],
    })
  })

  it("explains configurations external tools run as files with the rule off", async () => {
    const [rule] = (await explain("operation-summary", { cwd: join(base, "spectral") })).rules
    expect(rule?.configuration).toMatchObject({
      kind: "files",
      sources: [join(base, "spectral/.spectral.yaml")],
      severity: "off",
      settings: [],
    })
  })

  it("rejects an id that is neither a catalog rule nor a configuration's rule", async () => {
    await expect(explain("no-such-rule", { discover: false })).rejects.toMatchObject({ code: "unsupported-input" })
    await expect(explain("my-rule", { cwd: join(base, "spectral") })).rejects.toThrow('Unknown rule "my-rule"')
    await expect(explain("operation-tags", { discover: false })).rejects.toThrow('Unknown rule "operation-tags"')
  })
})
