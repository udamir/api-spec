import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { explain } from "../../src/linter/explain.ts"

let base = ""

const write = (name: string, text: string): string => {
  const file = join(base, name)
  mkdirSync(join(file, ".."), { recursive: true })
  writeFileSync(file, text)
  return file
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-explain-")))
  write(
    "spectral/.spectral.yaml",
    "extends: spectral:oas\nrules:\n  operation-tags: off\n  my-rule:\n    given: $\n    then: { function: truthy }\n",
  )
  write("native/aspec-lint.yaml", "extends: aspec:recommended\nrules:\n  operation-tags: error\n")
  write("proto/buf.yaml", "version: v1\n")
  mkdirSync(join(base, "empty"))
})

afterAll(() => rmSync(base, { recursive: true, force: true }))

describe("explain", () => {
  it("explains a rule under the default, aspec:recommended", async () => {
    const explanation = await explain("operation-tags", { cwd: join(base, "empty") })
    expect(explanation.query).toBe("operation-tags")
    expect(explanation.custom).toEqual([])
    const [rule] = explanation.rules
    expect(rule).toMatchObject({
      id: "operation-tags",
      writtenAs: [],
      documentation: "docs/rules/operation-tags.md",
      native: { severity: "warn", recommended: true },
    })
    expect(rule?.configuration.kind).toBe("default")
    expect(rule?.configuration.sources).toEqual(["aspec:recommended"])
    expect(rule?.configuration.settings[0]?.winner).toMatchObject({
      layer: "aspec:recommended",
      severity: "warn",
      enabled: true,
      profile: "native",
    })
    expect(rule?.presets.map((use) => use.preset)).toContain("spectral:oas")
  })

  it("explains every rule a vendor id names, with the native options", async () => {
    const explanation = await explain("oas3-api-servers", { discover: false })
    expect(explanation.rules.map((rule) => [rule.id, rule.writtenAs])).toEqual([
      ["no-empty-servers", ["spectral", "vacuum"]],
      ["no-server-trailing-slash", ["vacuum"]],
    ])
    expect(explanation.rules[1]?.nativeOptions).toEqual([
      { name: "scope", default: "all", expected: '"root" or "all"' },
    ])
  })

  it("takes a built-in ruleset's settings", async () => {
    const [rule] = (await explain("operation-tags", { ruleset: "spectral:oas" })).rules
    expect(rule?.configuration).toMatchObject({ kind: "builtin", sources: ["spectral:oas"] })
    expect(rule?.configuration.settings[0]?.winner).toMatchObject({ id: "operation-tags", profile: "spectral" })
    const [off] = (await explain("operation-4xx-response", { ruleset: "spectral:oas" })).rules
    expect(off?.configuration.settings).toEqual([])
  })

  it("takes the configuration files' settings, and their own rules", async () => {
    const cwd = join(base, "spectral")
    const [rule] = (await explain("operation-tags", { cwd })).rules
    expect(rule?.configuration.kind).toBe("files")
    expect(rule?.configuration.sources).toEqual([join(cwd, ".spectral.yaml")])
    expect(rule?.configuration.settings[0]?.winner).toMatchObject({ enabled: false, strength: "explicit" })
    expect(await explain("my-rule", { cwd })).toEqual({
      query: "my-rule",
      rules: [],
      custom: [{ name: "my-rule", layer: join(cwd, ".spectral.yaml") }],
    })
    const [native] = (await explain("operation-tags", { cwd: join(base, "native") })).rules
    expect(native?.configuration.settings[0]?.winner).toMatchObject({ severity: "error", profile: "native" })
  })

  it("explains protobuf rules under aspec:protoapi and a buf.yaml", async () => {
    const [rule] = (await explain("FIELD_LOWER_SNAKE_CASE", { discover: false })).rules
    expect(rule?.id).toBe("protoapi-field-lower-snake-case")
    expect(rule?.presets).toEqual([
      { preset: "aspec:protoapi", severities: [{ severity: "error", versions: ["proto"] }] },
    ])
    expect(rule?.configuration.settings[0]?.winner).toMatchObject({ layer: "aspec:protoapi", severity: "error" })
    const [off] = (await explain("protoapi-comment-enum", { ruleset: "aspec:protoapi" })).rules
    expect(off?.configuration).toMatchObject({ kind: "builtin", sources: ["aspec:protoapi"] })
    const [legacy] = (await explain("protoapi-comment-enum", { ruleset: "fast-lint:protoapi" })).rules
    expect(legacy?.configuration).toMatchObject({ kind: "builtin", sources: ["aspec:protoapi"] })
    expect(off?.configuration.settings[0]?.winner).toMatchObject({ enabled: false, severity: "off" })
    const buf = join(base, "proto/buf.yaml")
    const [module] = (await explain("protoapi-comment-enum", { ruleset: buf })).rules
    expect(module?.configuration).toEqual({ kind: "files", sources: [buf], settings: [] })
  })

  it("rejects an id that is neither a catalog rule nor a configuration's rule", async () => {
    await expect(explain("no-such-rule", { discover: false })).rejects.toMatchObject({ code: "unsupported-input" })
    await expect(explain("no-such-rule", { cwd: join(base, "spectral") })).rejects.toThrow(
      'Unknown rule "no-such-rule"',
    )
  })
})
