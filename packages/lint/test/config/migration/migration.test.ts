// `migrateConfiguration` on tool configurations written to a temporary directory: the imports with their dialects,
// ignore files, several configuration files, sources and their errors, writing.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { loadRuleset } from "../../../src/config/load.ts"
import { migrateConfiguration } from "../../../src/config/migration/lazy.ts"

const dirs: string[] = []

const tree = (files: Readonly<Record<string, string>>): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-migration-")))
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
  it("imports a Spectral ruleset unchanged", async () => {
    const cwd = tree({ ".spectral.yaml": SPECTRAL, "functions/has-title.js": FUNCTION })
    const result = await migrateConfiguration({ cwd })
    expect(result.config).toEqual({ import: [".spectral.yaml"] })
    expect(result.text).toBe(
      "# aspec lint configuration migrated from .spectral.yaml by `aspec lint migrate`.\n" +
        "# The imported files run unchanged, each by its own tool.\n" +
        "# `aspec lint migrate --native` converts their rules to native ones.\n" +
        "\n" +
        "import:\n  - .spectral.yaml\n",
    )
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
    expect(loaded.files).toEqual([join(cwd, "aspec-lint.yaml")])
    expect(loaded.tools).toEqual([
      { tool: "spectral", origin: join(cwd, "aspec-lint.yaml"), file: join(cwd, ".spectral.yaml") },
    ])
  })

  it("names the ignore files given, and none by default: a tool reads its own ignore file", async () => {
    const cwd = tree({ "redocly.yaml": "extends: [minimal]\n", ".redocly.lint-ignore.yaml": "{}\n" })
    const found = await migrateConfiguration({ cwd, from: "redocly" })
    expect(found.config).toEqual({ import: ["redocly.yaml"] })
    expect(found.ignoreFiles).toEqual([])
    const given = await migrateConfiguration({ cwd, ignoreFiles: ["ignore/accepted.yaml"] })
    expect(given.config["ignoreFiles"]).toEqual(["ignore/accepted.yaml"])
    expect(given.ignoreFiles).toEqual([join(cwd, "ignore/accepted.yaml")])
  })

  it("imports several configuration files in discovery order, or the dialect asked for", async () => {
    const cwd = tree({
      ".spectral.yaml": "extends: [spectral:oas]\nrules:\n  info-contact: error\n",
      "redocly.yaml": "rules:\n  info-contact: warn\n",
    })
    expect((await migrateConfiguration({ cwd })).config).toEqual({ import: [".spectral.yaml", "redocly.yaml"] })
    expect((await migrateConfiguration({ cwd, from: "spectral" })).sources).toEqual([
      { file: join(cwd, ".spectral.yaml"), dialect: "spectral" },
    ])
  })
})

describe("migrateConfiguration sources", () => {
  it("tells given files' dialects by name (else Spectral's), or takes the dialect asked for", async () => {
    const cwd = tree({
      "vacuum.yaml": "extends: [[vacuum:oas, recommended]]\n",
      "rules.json": '{"rules": {}}',
      "redocly.yaml": "rules: {}\n",
    })
    expect((await migrateConfiguration({ cwd, files: ["rules.json", "redocly.yaml"] })).config).toEqual({
      import: [{ file: "rules.json", dialect: "spectral" }, "redocly.yaml"],
    })
    const forced = await migrateConfiguration({ cwd, files: ["vacuum.yaml"], from: "vacuum" })
    expect(forced.config).toEqual({ import: [{ file: "vacuum.yaml", dialect: "vacuum" }] })
  })

  it("refuses what it cannot migrate", async () => {
    const cwd = tree({ "vacuum.yaml": "extends: [[vacuum:oas, recommended]]\n", ".spectral.yaml": "rules: {}\n" })
    await expect(migrateConfiguration({ cwd, from: "vacuum" })).rejects.toThrow("vacuum rulesets are not discovered")
    await expect(
      migrateConfiguration({ cwd, files: ["vacuum.yaml", ".spectral.yaml"], from: "vacuum" }),
    ).rejects.toThrow("a vacuum ruleset is migrated on its own")
    await expect(migrateConfiguration({ cwd, from: "redocly" })).rejects.toThrow("no Redocly configuration found")
    const empty = tree({ "readme.md": "" })
    await expect(migrateConfiguration({ cwd: empty })).rejects.toThrow("no Spectral or Redocly configuration found")
    await expect(migrateConfiguration({ cwd: empty, from: "spectral" })).rejects.toThrow(
      "no Spectral configuration found",
    )
  })

  it("defaults to the working directory", async () => {
    await expect(migrateConfiguration({ files: ["missing.yaml"], from: "spectral" })).rejects.toThrow(
      "missing.yaml cannot be read",
    )
  })
})
