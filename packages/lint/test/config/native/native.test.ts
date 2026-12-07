/* oxlint-disable unicorn/no-thenable -- declarative rules name their checks `then` */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { AspecLintError, type Ruleset, type SeverityOrOff } from "../../../src/core/index.ts"
import { truthy } from "../../../src/rules/functions.ts"
import { oas3 } from "../../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { findRuleset, isNativeConfigFile } from "../../../src/config/discover.ts"
import type { RulesetValidationError } from "../../../src/config/errors.ts"
import { defaultIO, type LoaderIO } from "../../../src/config/io.ts"
import { loadRuleset } from "../../../src/config/load.ts"
import { codeOf } from "../../../src/config/native/validate.ts"

/** Files and directories in memory: a directory is a key ending in `/` listing its names. */
const memory = (files: Readonly<Record<string, string>>): Partial<LoaderIO> => ({
  readFile: (file) =>
    files[file] === undefined ? Promise.reject(new Error(`ENOENT: ${file}`)) : Promise.resolve(files[file] ?? ""),
  listDirectory: (path) => {
    const prefix = `${path}/`
    const names = Object.keys(files)
      .filter((file) => file.startsWith(prefix))
      .map((file) => file.slice(prefix.length))
    return Promise.resolve(names.length === 0 ? undefined : names)
  },
})

const rule = (name: string, severity: SeverityOrOff = 1): Ruleset["rules"][string] => ({
  type: "spectral",
  name,
  description: null,
  message: null,
  severity,
  recommended: name !== "not-recommended",
  formats: [oas3],
  documentationUrl: null,
  given: [{ formats: null, expressions: ["$.info"] }],
  then: [{ function: truthy, functionName: "truthy", field: "contact" }],
  resolved: false,
})

const builtin: Ruleset = {
  rules: { "info-contact": rule("info-contact"), "not-recommended": rule("not-recommended") },
  formats: [oas3],
  parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
  locationOverrides: [],
}

const OP_RULE = "    on: Operation\n    then: { field: summary, truthy: true }\n"

const load = (files: Readonly<Record<string, string>>, file = "/p/aspec-lint.yaml") =>
  loadRuleset(file, { io: memory(files), builtins: { "spectral:test": builtin } })

/** The validation errors a load rejects with: `code path message @line:character`. */
const errors = async (files: Readonly<Record<string, string>>, file?: string): Promise<string[]> => {
  try {
    await load(files, file)
  } catch (error) {
    if (!(error instanceof AggregateError)) throw error
    return error.errors.map((item: RulesetValidationError) => {
      const start = item.range?.start
      return `${item.code} ${item.path.join("/")} ${item.message}${start === undefined ? "" : ` @${start.line}:${start.character}`}`
    })
  }
  return []
}

describe("aspec-lint.yaml", () => {
  it("is recognized by name and preferred by discovery", async () => {
    expect(
      ["aspec-lint.yaml", ".fast-lint.yml", "fast-lint.json", "a/aspec-lint.yaml"].map(isNativeConfigFile),
    ).toEqual([true, true, true, true])
    expect(isNativeConfigFile("fast-lint.js")).toBe(false)
    const directory = mkdtempSync(join(tmpdir(), "fast-lint-native-"))
    try {
      writeFileSync(join(directory, ".spectral.yaml"), "rules: {}\n")
      expect(await findRuleset(directory)).toBe(join(directory, ".spectral.yaml"))
      writeFileSync(join(directory, "aspec-lint.yaml"), "rules: {}\n")
      expect(await findRuleset(directory)).toBe(join(directory, "aspec-lint.yaml"))
      expect(await defaultIO.listDirectory(directory)).toContain("aspec-lint.yaml")
      expect(await defaultIO.listDirectory(join(directory, "aspec-lint.yaml"))).toBeUndefined()
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it("reads the lint: section of aspec.yaml, inline or from the file it names", async () => {
    const section = `version: 1\nlint:\n  rules:\n    op-summary:\n${OP_RULE.replace(/^/gm, "  ")}`
    const inline = await load({ "/p/aspec.yaml": section }, "/p/aspec.yaml")
    expect(inline.source).toBe("/p/aspec.yaml")
    expect(inline.ruleset.rules["op-summary"]).toMatchObject({ type: "native", on: ["Operation"] })
    const named = await load(
      {
        "/p/aspec.yaml": "version: 1\nlint: { config: ./lint/aspec-lint.yaml }\n",
        "/p/lint/aspec-lint.yaml": `rules:\n  op-summary:\n${OP_RULE}`,
      },
      "/p/aspec.yaml",
    )
    expect(named.ruleset.rules["op-summary"]).toMatchObject({ type: "native" })
    expect(await errors({ "/p/aspec.yaml": "lint:\n  nope: 1\n" }, "/p/aspec.yaml")).toEqual([
      'invalid-ruleset-definition nope #/nope: unknown member "nope" @1:8',
    ])
    await expect(load({ "/p/aspec.yaml": "version: 1\n" }, "/p/aspec.yaml")).rejects.toMatchObject({
      code: "ruleset-invalid",
      message: "/p/aspec.yaml has no lint: section (a mapping) to configure the linter",
    })
  })

  it("compiles declarative rules with their members", async () => {
    const loaded = await load({
      "/p/aspec-lint.yaml": `x-owner: me
description: Conventions.
rules:
  op-summary:
    description: Operations have a summary.
    message: "{{error}}"
    on: [Operation]
    formats: [oas3]
    when: [{ deprecated: false }]
    then: [{ field: summary, truthy: true }]
    severity: hint
    resolved: true
    documentationUrl: https://example.com/op-summary
    category: [docs, style]
    aliases: [OP001]
    x-ticket: GOV-1
  one-category:
${OP_RULE}    category: docs
`,
    })
    expect(loaded.source).toBe("/p/aspec-lint.yaml")
    expect(loaded.hasOverrides).toBe(false)
    expect(loaded.files).toEqual(["/p/aspec-lint.yaml"])
    expect(loaded.ruleset.rules["op-summary"]).toMatchObject({
      type: "native",
      on: ["Operation"],
      severity: 3,
      needs: "resolved",
      description: "Operations have a summary.",
      message: "{{error}}",
      documentationUrl: "https://example.com/op-summary",
      categories: ["docs", "style"],
      aliases: ["OP001"],
    })
    expect(loaded.ruleset.rules["one-category"]?.categories).toEqual(["docs"])
    expect(loaded.ruleset.formats.map((format) => format.displayName)).toContain("ProtoAPI 0.x")
    expect(loaded.ruleset.parserOptions).toEqual({ duplicateKeys: 0, incompatibleValues: 0 })
    expect(loaded.forSource("/p/api.yaml")).toBe(loaded.ruleset)
  })

  it("extends built-in rulesets with Spectral's modes and changes their severities", async () => {
    const recommended = await load({
      "/p/aspec-lint.yaml":
        "extends: spectral:test\nrules:\n  info-contact: error\n  not-recommended: { severity: warn }\n",
    })
    expect(recommended.ruleset.rules["info-contact"]).toMatchObject({ severity: 0, enabled: true })
    expect(recommended.ruleset.rules["not-recommended"]).toMatchObject({ severity: 1, enabled: true })
    const all = await load({ "/p/aspec-lint.yaml": "extends: [[spectral:test, all]]\nrules:\n  info-contact: off\n" })
    expect(all.ruleset.rules["info-contact"]).toMatchObject({ severity: 1, enabled: false })
    expect(all.ruleset.rules["not-recommended"]?.enabled).toBe(true)
    const off = await load({ "/p/aspec-lint.yaml": "extends: [[spectral:test, off]]\n" })
    expect(off.ruleset.rules["info-contact"]?.enabled).toBe(false)
    expect(off.ruleset.formats[0]).toBe(oas3)
  })

  it("loads the built-in rulesets lazily", async () => {
    const loaded = await loadRuleset("/p/aspec-lint.yaml", {
      io: memory({ "/p/aspec-lint.yaml": "extends: spectral:oas\nrules:\n  operation-tags: off\n" }),
    })
    expect(loaded.ruleset.rules["operation-tags"]?.enabled).toBe(false)
    expect(loaded.ruleset.rules["info-contact"]?.type).toBe("spectral")
  })

  it("extends rule files and directories, each file once, later definitions winning", async () => {
    const loaded = await load({
      "/p/aspec-lint.yaml": "extends: [./base.yaml, ./conventions]\nrules:\n  from-dir: error\n",
      "/p/base.yaml": `extends: ./aspec-lint.yaml\nrules:\n  base-rule:\n${OP_RULE}  redefined:\n${OP_RULE}`,
      "/p/conventions/b.yml": `rules:\n  from-dir:\n${OP_RULE}  redefined:\n${OP_RULE}    severity: error\n`,
      "/p/conventions/a.json": JSON.stringify({ rules: { "base-rule": "info" } }),
      "/p/conventions/notes.md": "# not a rule file",
    })
    expect(loaded.files).toEqual([
      "/p/aspec-lint.yaml",
      "/p/base.yaml",
      "/p/conventions/a.json",
      "/p/conventions/b.yml",
    ])
    expect(Object.keys(loaded.ruleset.rules)).toEqual(["base-rule", "redefined", "from-dir"])
    expect(loaded.ruleset.rules["redefined"]?.severity).toBe(0)
    expect(loaded.ruleset.rules["from-dir"]).toMatchObject({ severity: 0, enabled: true })
  })

  it("scopes rule settings to APIs and overrides", async () => {
    const loaded = await load({
      "/p/aspec-lint.yaml": `rules:
  r:
${OP_RULE}apis:
  - name: orders
    entry: ./specs/orders.yaml
    rules: { r: error }
  - name: legacy-billing
    glob: "legacy/*.yaml"
overrides:
  - apis: [legacy-*]
    rules: { r: off }
  - files: ["**/beta/*.yaml"]
    rules: { r: hint }
`,
    })
    expect(loaded.hasOverrides).toBe(true)
    const orders = loaded.forSource("/p/specs/orders.yaml")
    expect(orders.rules["r"]?.severity).toBe(0)
    expect(loaded.forSource("/p/specs/orders.yaml")).toBe(orders)
    expect(loaded.forSource("/p/legacy/billing.yaml").rules["r"]?.enabled).toBe(false)
    expect(loaded.forSource("/p/x/beta/a.yaml").rules["r"]?.severity).toBe(3)
    expect(loaded.forSource("/p/other.yaml")).toBe(loaded.ruleset)
    expect(loaded.forSource(null)).toBe(loaded.ruleset)
  })
})

describe("invalid configurations", () => {
  it("are rejected with the path, the file and the range of each offending value", async () => {
    expect(
      await errors({
        "/p/aspec-lint.yaml": `nope: 1
rules:
  bad-kind:
    on: Thing
    then: { defined: true }
  bad-check:
    on: Api
    then: [{ nope: 1 }, { casing: upper }]
  bad-severity: loud
  bad-formats:
    on: Api
    formats: [oas9]
    then: { defined: true }
  bad-length:
    on: Api
    then: { minLength: -1.5 }
`,
      }),
    ).toEqual([
      'invalid-ruleset-definition nope #/nope: unknown member "nope" @0:6',
      "invalid-rule-definition rules/bad-kind/on #/rules/bad-kind/on: must be equal to one of the allowed values @3:8",
      'invalid-rule-definition rules/bad-check/then/0/nope #/rules/bad-check/then/0/nope: unknown member "nope" @7:19',
      'invalid-rule-definition rules/bad-check/then/1/casing #/rules/bad-check/then/1/casing: must be equal to one of the allowed values: "flat", "camel", "pascal", "kebab", "cobol", "snake", "macro" @7:34',
      'invalid-severity rules/bad-severity #/rules/bad-severity: must be equal to one of the allowed values: "error", "warn", "info", "hint", "off", 0, 1, 2, 3 @8:16',
      "invalid-format rules/bad-formats/formats/0 #/rules/bad-formats/formats/0: must be equal to one of the allowed values @11:14",
      "invalid-rule-definition rules/bad-length/then/minLength #/rules/bad-length/then/minLength: must be integer @15:23",
    ])
  })

  it("report what the compiler, extends and settings reject", async () => {
    expect(
      await errors({
        "/p/aspec-lint.yaml": `extends: [spectral:nope, [./base.yaml, all]]
rules:
  r:
    on: Api
    when: { unique: Api }
    then: { defined: true }
  unknown: error
apis:
  - name: a
    entry: a.yaml
    rules: { missing: off }
`,
      }),
    ).toEqual([
      "invalid-extend-definition extends/1 #/extends/1: only built-in and Spectral rulesets take an extends mode @0:25",
      'invalid-extend-definition extends/0 #/extends/0: unknown built-in ruleset "spectral:nope" @0:10',
      'invalid-rule-definition rules/r/when/unique #/rules/r/when/unique: "unique" is only allowed in a top-level "then" item @4:20',
      'invalid-rule-definition rules/unknown #/rules/unknown: unknown rule "unknown" @6:11',
      'invalid-rule-definition apis/0/rules/missing #/apis/0/rules/missing: unknown rule "missing" @10:22',
    ])
  })

  it("check APIs, overrides and the members a rule file may have", async () => {
    expect(
      await errors({
        "/p/aspec-lint.yaml":
          "extends: ./rules.yaml\napis:\n  - { name: a, entry: a.yaml, glob: '*.yaml' }\noverrides:\n  - { rules: {} }\n",
        "/p/rules.yaml": "apis: []\n",
      }),
    ).toEqual([
      "invalid-override-definition apis/0 #/apis/0: must match exactly one schema in oneOf @2:4",
      "invalid-override-definition overrides/0 #/overrides/0: must NOT have fewer than 2 properties @4:4",
    ])
    expect(await errors({ "/p/aspec-lint.yaml": "extends: ./rules.yaml\n", "/p/rules.yaml": "apis: []\n" })).toEqual([
      'invalid-ruleset-definition apis #/apis: unknown member "apis" @0:5',
    ])
  })

  it("reject files that do not parse, are not objects or do not exist", async () => {
    expect(await errors({ "/p/aspec-lint.yaml": "rules: [\n" })).toHaveLength(1)
    expect(await errors({ "/p/fast-lint.json": "[]" }, "/p/fast-lint.json")).toEqual([
      "invalid-ruleset-definition  #: must be an object @0:0",
    ])
    await expect(load({})).rejects.toThrow(AspecLintError)
  })

  it("name the right code for each place", () => {
    expect(codeOf(["rules", "r", "severity"])).toBe("invalid-severity")
    expect(codeOf(["overrides", "0", "rules", "r"])).toBe("invalid-override-definition")
    expect(codeOf(["description"])).toBe("invalid-ruleset-definition")
    expect(codeOf([])).toBe("invalid-ruleset-definition")
    expect(codeOf(["extends"])).toBe("invalid-extend-definition")
    expect(codeOf(["rules"])).toBe("invalid-ruleset-definition")
  })
})
