// `migrateConfiguration` on vendor configurations written to a temporary directory: the default migration (imports,
// ignore files, the merge of several vendor files), `--native` (rules set natively, rules left to the vendor with the
// reason), sources and their errors, writing. The parity of the results is `packages/cli/test/migrate-parity.test.ts`.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { loadRuleset } from "../../../src/config/load.ts"
import { migrateConfiguration } from "../../../src/config/migration/lazy.ts"
import type { RuleMigration } from "../../../src/config/migration/types.ts"

/** The reason a rule stays with the vendor, the setting or differences of a rule set natively (else undefined). */
const reasonOf = (rule: RuleMigration | undefined): string | undefined =>
  rule?.native === false ? rule.reason : undefined
const nativeDifferences = (rule: RuleMigration | undefined): readonly string[] =>
  rule?.native === true ? rule.differences : []

const dirs: string[] = []

const tree = (files: Readonly<Record<string, string>>): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-migration-")))
  dirs.push(dir)
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  return dir
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

const SPECTRAL = `extends: [spectral:oas]
functions: [has-title]
rules:
  info-contact: error
  own-title:
    given: $.info
    then: { field: title, function: has-title }
  own-truthy:
    given: $.info
    then: { field: version, function: truthy }
`

const FUNCTION = "module.exports = (value) => (value ? [] : [{ message: 'no title' }])\n"

describe("migrateConfiguration (default)", () => {
  it("imports a Spectral ruleset unchanged and lists its custom rules with their custom functions", async () => {
    const cwd = tree({ ".spectral.yaml": SPECTRAL, "functions/has-title.js": FUNCTION })
    const result = await migrateConfiguration({ cwd })
    expect(result.config).toEqual({ import: [".spectral.yaml"] })
    expect(result.text).toBe(
      "# aspec lint configuration migrated from .spectral.yaml by `aspec lint migrate`.\n" +
        "# The vendor files are imported with their own semantics, so results stay the same.\n" +
        "# `aspec lint migrate --native` moves the rules aspec lint implements natively into this file.\n" +
        "import:\n  - .spectral.yaml\n",
    )
    expect(result.custom).toEqual([
      { name: "own-title", file: join(cwd, ".spectral.yaml"), functions: ["has-title"] },
      { name: "own-truthy", file: join(cwd, ".spectral.yaml"), functions: [] },
    ])
    expect(result.rules).toEqual([])
    expect(result.written).toBe(false)
  })

  it("writes aspec-lint.yaml, refusing to replace one unless allowed", async () => {
    const cwd = tree({ ".spectral.yaml": "rules: {}\n" })
    const written = await migrateConfiguration({ cwd, write: true })
    expect(written.written).toBe(true)
    expect(readFileSync(join(cwd, "aspec-lint.yaml"), "utf8")).toBe(written.text)
    await expect(migrateConfiguration({ cwd, write: true })).rejects.toThrow("aspec-lint.yaml exists")
    await expect(migrateConfiguration({ cwd, write: true, overwrite: true })).resolves.toMatchObject({ written: true })
    const loaded = await loadRuleset(join(cwd, "aspec-lint.yaml"))
    expect(loaded.files).toEqual([join(cwd, "aspec-lint.yaml"), join(cwd, ".spectral.yaml")])
  })

  it("names the ignore file next to redocly.yaml, and given ignore files instead", async () => {
    const cwd = tree({ "redocly.yaml": "extends: [minimal]\n", ".redocly.lint-ignore.yaml": "{}\n" })
    const found = await migrateConfiguration({ cwd, from: "redocly" })
    expect(found.config).toEqual({ import: ["redocly.yaml"], ignoreFiles: [".redocly.lint-ignore.yaml"] })
    expect(found.ignoreFiles).toEqual([join(cwd, ".redocly.lint-ignore.yaml")])
    const given = await migrateConfiguration({ cwd, ignoreFiles: ["ignore/vacuum.yaml"] })
    expect(given.config["ignoreFiles"]).toEqual(["ignore/vacuum.yaml"])
    const none = tree({ "redocly.yaml": "extends: [minimal]\n" })
    expect((await migrateConfiguration({ cwd: none })).config).toEqual({ import: ["redocly.yaml"] })
  })

  it("writes the rules several vendor files set differently natively at the stricter severity (D-55)", async () => {
    const cwd = tree({
      ".spectral.yaml": "extends: [spectral:oas]\nrules:\n  info-contact: error\n",
      "redocly.yaml": "rules:\n  info-contact: warn\n",
    })
    const result = await migrateConfiguration({ cwd })
    expect(result.config).toEqual({ import: [".spectral.yaml", "redocly.yaml"], rules: { "info-contact": "error" } })
    expect(result.notes[0]).toBe(
      "1 rules set differently by the vendor files run natively at the stricter severity (D-55)",
    )
    expect((await migrateConfiguration({ cwd, from: "spectral" })).sources).toEqual([
      { file: join(cwd, ".spectral.yaml"), dialect: "spectral" },
    ])
  })

  it("writes a conflict as D-55 runs it: the native rule with its defaults", async () => {
    const cwd = tree({
      ".spectral.yaml": "extends: [spectral:oas]\nrules:\n  operation-success-response: warn\n",
      "redocly.yaml": "rules:\n  operation-2xx-response: { severity: error, validateWebhooks: true }\n",
    })
    const { config } = await migrateConfiguration({ cwd })
    expect(config["rules"]).toEqual({ "operation-success-response": "error" })
  })
})

describe("migrateConfiguration sources", () => {
  it("tells given files' dialects: by name, a vacuum ruleset by content, else Spectral", async () => {
    const cwd = tree({
      "vacuum.yaml": "extends: [[vacuum:oas, recommended]]\n",
      "vacuum.json": '{"extends": "vacuum:owasp"}',
      "rules.json": '{"rules": {}}',
      "rules.js": "module.exports = { rules: {} }\n",
    })
    const vacuum = await migrateConfiguration({ cwd, files: ["vacuum.yaml"] })
    expect(vacuum.config).toEqual({ import: [{ file: "vacuum.yaml", dialect: "vacuum" }] })
    expect((await migrateConfiguration({ cwd, files: ["vacuum.json"] })).sources[0]?.dialect).toBe("vacuum")
    expect((await migrateConfiguration({ cwd, files: ["rules.json"] })).config).toEqual({
      import: [{ file: "rules.json", dialect: "spectral" }],
    })
    expect((await migrateConfiguration({ cwd, files: ["rules.js"] })).sources[0]?.dialect).toBe("spectral")
    const forced = await migrateConfiguration({ cwd, files: ["vacuum.yaml"], from: "vacuum" })
    expect(forced.sources[0]?.dialect).toBe("vacuum")
  })

  it("refuses what it cannot migrate", async () => {
    const cwd = tree({ "vacuum.yaml": "extends: [[vacuum:oas, recommended]]\n", ".spectral.yaml": "rules: {}\n" })
    await expect(migrateConfiguration({ cwd, from: "vacuum" })).rejects.toThrow("vacuum rulesets are not discovered")
    await expect(migrateConfiguration({ cwd, files: ["vacuum.yaml", ".spectral.yaml"] })).rejects.toThrow(
      "a vacuum ruleset is migrated on its own",
    )
    await expect(migrateConfiguration({ cwd, from: "redocly" })).rejects.toThrow("no Redocly configuration found")
    const empty = tree({ "readme.md": "" })
    await expect(migrateConfiguration({ cwd: empty })).rejects.toThrow("no Spectral or Redocly configuration found")
    await expect(migrateConfiguration({ cwd: empty, from: "spectral" })).rejects.toThrow(
      "no Spectral configuration found",
    )
  })

  it("defaults to the working directory", async () => {
    await expect(migrateConfiguration({ files: ["missing.yaml"], from: "spectral" })).rejects.toThrow()
  })
})

describe("migrateConfiguration (native)", () => {
  it("sets the rules a native implementation covers by canonical id and keeps custom rules", async () => {
    const cwd = tree({ ".spectral.yaml": SPECTRAL, "functions/has-title.js": FUNCTION })
    const result = await migrateConfiguration({ cwd, native: true })
    const rules = result.config["rules"] as Record<string, unknown>
    expect(rules["info-contact"]).toBe("error")
    expect(rules["no-server-trailing-slash"]).toEqual({ severity: "warn", options: { scope: "root" } })
    expect(result.config["import"]).toEqual([".spectral.yaml"])
    expect(result.text).toContain("`aspec lint migrate --native`")
    const servers = result.rules.find((rule) => rule.rule === "no-empty-servers")
    expect(servers).toMatchObject({ native: true, vendorIds: ["oas3-api-servers"], dialect: "spectral" })
    expect(nativeDifferences(servers)).toContain("result code no-empty-servers (was oas3-api-servers)")
  })

  it("leaves rules to the vendor file: redefined, set per document, x-webhooks, set per version", async () => {
    const cwd = tree({
      ".spectral.yaml":
        "extends: [spectral:oas]\nrules:\n  info-contact:\n    given: $.info\n    then: { field: contact, function: truthy }\n  asyncapi2-tags:\n    given: $\n    then: { function: truthy }\noverrides:\n  - files: ['legacy/**']\n    rules: { operation-tags: off }\n",
    })
    const spectral = await migrateConfiguration({ cwd, native: true })
    const reason = (id: string) => reasonOf(spectral.rules.find((rule) => rule.rule === id))
    expect(reason("info-contact")).toBe("the configuration defines this rule itself")
    expect(reason("operation-tags")).toBe("set per document (overrides or apis)")
    const tags = spectral.rules.find((rule) => rule.vendorIds.includes("asyncapi2-tags"))
    expect(reasonOf(tags)).toBe("the configuration defines this rule itself")
    const redocly = tree({
      "redocly.yaml":
        "extends: [recommended]\noas3_0Rules:\n  info-license: error\napis:\n  main:\n    root: a.yaml\n    rules: { tag-description: error }\n",
    })
    const result = await migrateConfiguration({ cwd: redocly, native: true })
    const why = (id: string) => reasonOf(result.rules.find((rule) => rule.rule === id))
    expect(why("operation-summary")).toBe(
      "also checks x-webhooks, which only redocly checks (vendor-specific behaviour)",
    )
    expect(why("info-license")).toBe("set differently per format version")
    expect(why("tag-description")).toBe("set per document (overrides or apis)")
    const minimal = tree({ "redocly.yaml": "extends: [minimal]\noas3_1Rules:\n  info-contact: warn\n" })
    const contact = (await migrateConfiguration({ cwd: minimal, native: true })).rules
    expect(reasonOf(contact.find((rule) => rule.rule === "info-contact"))).toBe(
      "enabled for some format versions and off for others",
    )
  })

  it("counts every rule of a JavaScript ruleset with overrides as set per document", async () => {
    const cwd = tree({
      "rules.js":
        "module.exports = { extends: [], rules: { r: { given: '$', then: { function: () => [] } } }, overrides: [{ files: ['x.yaml'], rules: { r: 'off' } }] }\n",
    })
    const result = await migrateConfiguration({ cwd, files: ["rules.js"], native: true })
    expect(result.rules).toEqual([])
    expect(result.custom).toEqual([{ name: "r", file: join(cwd, "rules.js"), functions: ["function"] }])
  })

  it("maps vacuum's rules with their pins and leaves vacuum-only checks", async () => {
    const cwd = tree({ "vacuum.yaml": "extends: [[vacuum:oas, recommended]]\nrules:\n  info-license-spdx: warn\n" })
    const result = await migrateConfiguration({ cwd, files: ["vacuum.yaml"], native: true })
    expect(reasonOf(result.rules.find((rule) => rule.rule === "info-license-spdx"))).toBe("no native implementation")
    const tags = result.rules.find((rule) => rule.rule === "operation-tags")
    expect(nativeDifferences(tags).some((line) => line.startsWith("location:"))).toBe(true)
  })
})
