// `aspec-lint.yaml` members `aspec lint migrate` writes: a configuration of one `import:` entry loads as the vendor file
// itself, `ignoreFiles`, `{ severity, options }` settings of catalog rules, and a native layer that brings no parser
// options or formats of its own when it has no rules.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { LayeredRuleset } from "../../../src/config/layers/loaded.ts"
import { describeConfiguration, loadRuleset } from "../../../src/config/load.ts"

const dirs: string[] = []

const tree = (files: Readonly<Record<string, string>>): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-imports-")))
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

const errorsOf = async (promise: Promise<unknown>): Promise<string[]> => {
  try {
    await promise
    return []
  } catch (error) {
    return error instanceof AggregateError ? error.errors.map((item: Error) => item.message) : [String(error)]
  }
}

describe("a aspec-lint.yaml of one import", () => {
  it("is the vendor file as its own front end loads it, with the configuration's ignore files", async () => {
    const dir = tree({
      "aspec-lint.yaml": "import: [redocly.yaml]\nignoreFiles: [ignore.yaml]\ndescription: migrated\nx-note: 1\n",
      "redocly.yaml": "rules:\n  info-contact: error\n",
    })
    const loaded = await loadRuleset(join(dir, "aspec-lint.yaml"), { allowRemote: false })
    expect(loaded).not.toBeInstanceOf(LayeredRuleset)
    expect(loaded.source).toBe(join(dir, "aspec-lint.yaml"))
    expect(loaded.files).toEqual([join(dir, "aspec-lint.yaml"), join(dir, "redocly.yaml")])
    expect(loaded.ignoreFiles).toEqual([join(dir, "ignore.yaml")])
    const base = {
      rules: {},
      formats: [],
      parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
      locationOverrides: [],
    } as const
    expect(loaded.forProto?.(base, null)).toBe(base)
    expect("explicitRules" in loaded).toBe(false)
    expect(Object.keys(loaded.forSource(join(dir, "a.yaml")).rules)).toContain("info-contact")
    const report = await describeConfiguration(loaded)
    expect(report.layers).toEqual([{ file: join(dir, "redocly.yaml"), dialect: "redocly" }])
  })

  it("loads Spectral rulesets and vacuum rulesets by their dialect", async () => {
    const dir = tree({
      "spectral/aspec-lint.yaml": "import: [{ file: rules.yaml, dialect: spectral }]\n",
      "spectral/rules.yaml": "rules:\n  r:\n    given: $\n    then: { function: truthy }\n",
      "vacuum/aspec-lint.yaml": "import: [{ file: rules.yaml, dialect: vacuum }]\n",
      "vacuum/rules.yaml": "extends: [[vacuum:oas, off]]\nrules:\n  info-contact: error\n",
    })
    const spectral = await loadRuleset(join(dir, "spectral/aspec-lint.yaml"))
    expect(Object.keys(spectral.ruleset.rules)).toEqual(["r"])
    expect(spectral.notes).toBeUndefined()
    expect(spectral.ignoreFiles).toBeUndefined()
    expect("forProto" in spectral).toBe(false)
    expect([...(spectral.explicitRules?.(null) ?? [])]).toEqual(["r"])
    const vacuum = await loadRuleset(join(dir, "vacuum/aspec-lint.yaml"))
    expect(Object.values(vacuum.ruleset.rules).map((rule) => rule.code)).toEqual(["info-contact"])
  })

  it("rejects a file of no known dialect, one that cannot be imported, and the vendor file's errors, at the entry", async () => {
    const dir = tree({
      "a/aspec-lint.yaml": "import: [rules.yaml]\n",
      "b/aspec-lint.yaml": "import: [buf.yaml]\n",
      "c/aspec-lint.yaml": "import: [redocly.yaml]\n",
      "c/redocly.yaml": "rules:\n  info-contact: nope\n",
    })
    expect((await errorsOf(loadRuleset(join(dir, "a/aspec-lint.yaml"))))[0]).toMatch(
      /^#\/import\/0: cannot tell the configuration kind of .*rules\.yaml/,
    )
    expect(await errorsOf(loadRuleset(join(dir, "b/aspec-lint.yaml")))).toEqual([
      "#/import/0: buf configurations cannot be imported yet",
    ])
    expect(await errorsOf(loadRuleset(join(dir, "c/aspec-lint.yaml")))).toEqual([
      '#/import/0: info-contact: invalid severity "nope" (error, warn or off)',
    ])
  })
})

describe("aspec-lint.yaml settings and ignore files", () => {
  it("passes { severity, options } to a catalog rule and names ignore files in a merged configuration", async () => {
    const dir = tree({
      "aspec-lint.yaml":
        "import: [redocly.yaml]\nignoreFiles: [a.yaml, sub/b.yaml]\nrules:\n  no-server-trailing-slash: { severity: error, options: { scope: root } }\n",
      "redocly.yaml": "rules: {}\n",
    })
    const loaded = await loadRuleset(join(dir, "aspec-lint.yaml"))
    expect(loaded).toBeInstanceOf(LayeredRuleset)
    expect(loaded.ignoreFiles).toEqual([join(dir, "a.yaml"), join(dir, "sub/b.yaml")])
    const report = await describeConfiguration(loaded)
    const rule = report.rules.find((item) => item.rule === "no-server-trailing-slash")
    expect(rule?.winner).toMatchObject({ severity: "error", options: { scope: "root" }, profile: "native" })
    const plain = tree({ "aspec-lint.yaml": "extends: [spectral:oas]\nignoreFiles: [i.yaml]\n" })
    expect((await loadRuleset(join(plain, "aspec-lint.yaml"))).ignoreFiles).toEqual([join(plain, "i.yaml")])
  })

  it("refuses options for a rule of the configuration's IR", async () => {
    const dir = tree({
      "aspec-lint.yaml": "extends: [spectral:oas]\nrules:\n  info-contact: { severity: warn, options: { a: 1 } }\n",
    })
    expect(await errorsOf(loadRuleset(join(dir, "aspec-lint.yaml")))).toEqual([
      "#/rules/info-contact: options are accepted for catalog rules only",
    ])
  })

  it("brings the parser options it writes, else those of its imports", async () => {
    const own = tree({
      "aspec-lint.yaml": "import: [redocly.yaml]\nparserOptions: { incompatibleValues: error }\n",
      "redocly.yaml": "rules: {}\n",
    })
    expect((await loadRuleset(join(own, "aspec-lint.yaml"))).ruleset.parserOptions.incompatibleValues).toBe(0)
    const imported = tree({
      "aspec-lint.yaml": "import: [redocly.yaml]\nrules:\n  info-contact: warn\n",
      "redocly.yaml": "rules: {}\n",
    })
    const loaded = await loadRuleset(join(imported, "aspec-lint.yaml"))
    expect(loaded.ruleset.parserOptions.incompatibleValues).toBe(-1)
  })
})
