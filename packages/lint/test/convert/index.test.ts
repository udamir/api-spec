import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import {
  checkMapping,
  convert,
  convertContext,
  finalEntry,
  moduleOptionProblems,
  totalsOf,
} from "../../src/convert/index.ts"
import type { ConversionEntry } from "../../src/convert/types.ts"
import { verify } from "../../src/convert/verify/index.ts"
import { lint, loadRuleset } from "../../src/linter/index.ts"
import { installed } from "../vendors/support.ts"
import { CWD, facts, memoryIO } from "./support.ts"

const FIXTURES = join(import.meta.dirname, "fixtures")

const OWN_RULES = [
  "rules:",
  "  summary-present:",
  "    description: Operations have a summary",
  "    given: $.paths[*][get,put]",
  "    severity: error",
  "    then:",
  "      field: summary",
  "      function: truthy",
  "  path-keys-kebab:",
  "    given: $.paths[*]~",
  "    then:",
  "      function: pattern",
  "      functionOptions: { match: '^(/[a-z0-9-{}]+)+$' }",
].join("\n")

describe("the mapping check", () => {
  it("finds every native id and option of the tables in the native catalog", async () => {
    await expect(checkMapping()).resolves.toEqual([])
  })

  it("reports module options without their native rule or option", () => {
    const catalog = facts([{ id: "a", options: ["x"] }])
    expect(moduleOptionProblems(catalog, { one: ["a", "x"], two: ["a", "y"], three: ["b", "x"] })).toEqual([
      `module option two → a: no native option "y"`,
      "module option three → b: no such native rule",
    ])
    expect(moduleOptionProblems(catalog)).toEqual([
      "module option enum_zero_value_suffix → enum-zero-value-unspecified: no such native rule",
    ])
  })
})

describe("convert", () => {
  it("converts each kind of configuration file", async () => {
    for (const [directory, tool] of [
      ["rulesets", "spectral"],
      ["assertions", "redocly"],
      ["plugin", "graphql-eslint"],
      ["module", "buf"],
    ] as const) {
      const result = await convert({ cwd: join(FIXTURES, directory) })
      expect(result.inputs).toEqual([{ file: expect.any(String), tool }])
      expect(result.text.startsWith(`# Converted by aspec lint convert from ${result.inputs[0]?.file ?? ""}\n`)).toBe(
        true,
      )
      expect(result.totals.rules).toBe(result.entries.length)
      expect(result.totals.catalog + result.totals.approximate).toBeGreaterThan(0)
      expect(Object.keys(result.config.rules ?? {}).length).toBeGreaterThan(0)
    }
  })

  it("writes configurations the loader reads, native ids outside the extended presets included", async () => {
    for (const directory of ["rulesets", "assertions", "plugin", "module"]) {
      const cwd = join(FIXTURES, directory)
      const result = await convert({ cwd })
      const file = join(cwd, "aspec-lint.yaml")
      const loaded = await loadRuleset(file, {
        io: { readFile: (path) => (path === file ? Promise.resolve(result.text) : readFile(path, "utf8")) },
      })
      const codes = new Set(Object.values(loaded.ruleset.rules).map((rule) => rule.code))
      for (const entry of result.entries)
        if (entry.outcome === "catalog")
          for (const id of entry.target ?? []) if (!id.startsWith("aspec:")) expect(codes).toContain(id)
    }
  })

  it("writes the same bytes on every run", async () => {
    const files = ["rulesets/.spectral.yaml", "assertions/redocly.yaml", "module/buf.yaml"]
    const first = await convert({ cwd: FIXTURES, files })
    const second = await convert({ cwd: FIXTURES, files, keep: "drop" })
    expect(second.text).toBe(first.text)
    expect(second.entries).toEqual(first.entries)
    expect(first.text).toContain(
      "# Converted by aspec lint convert from rulesets/.spectral.yaml, assertions/redocly.yaml, module/buf.yaml",
    )
  })

  it("keeps the unconverted rules running with `keep: import`", async () => {
    const result = await convert({ cwd: join(FIXTURES, "rulesets"), files: [".spectral.yaml"], keep: "import" })
    expect(result.config.extends).toContainEqual([".spectral.yaml", "off"])
    expect(result.totals.imported).toBeGreaterThan(0)
  })

  it.skipIf(!installed("@redocly/openapi-core"))(
    "keeps only the unconverted rules of an imported file running, so verify finds no result twice",
    async () => {
      const cwd = join(FIXTURES, "kept")
      const result = await convert({ cwd, files: ["redocly.yaml"], keep: "import" })
      const [entry] = result.config.import ?? []
      expect(entry).toMatchObject({ file: "redocly.yaml", dialect: "redocly", rules: { "operation-summary": "off" } })
      const verification = await verify(result, { documents: ["openapi.yaml"] })
      expect(verification.duplicated).toEqual([])
      expect(verification.rules.find((rule) => rule.id === "operation-summary")?.onlyNative).toHaveLength(1)
      // the whole file imported reports the converted rules a second time
      const whole = "extends:\n  - aspec:recommended\nimport:\n  - file: redocly.yaml\n    dialect: redocly\n"
      const twice = await verify({ ...result, text: whole }, { documents: ["openapi.yaml"] })
      expect(twice.duplicated).toContainEqual(
        expect.objectContaining({ code: "operation-summary", file: "openapi.yaml" }),
      )
    },
  )

  it.skipIf(!installed("@stoplight/spectral-core"))(
    "keeps a vacuum ruleset's unconverted rules running without vacuum's rule sets",
    async () => {
      const cwd = join(FIXTURES, "vacuum")
      const result = await convert({ cwd, files: ["ruleset.yaml"], keep: "import" })
      expect(result.entries.find((entry) => entry.id === "vacuum:oas")).toMatchObject({
        outcome: "unconvertible",
        reason: "out-of-scope",
      })
      expect(result.config.extends).toContainEqual(["ruleset.yaml", "off"])
      const file = join(cwd, "aspec-lint.yaml")
      const ruleset = await loadRuleset(file, {
        io: { readFile: (path) => (path === file ? Promise.resolve(result.text) : readFile(path, "utf8")) },
      })
      const results = await lint({ file: join(FIXTURES, "kept", "openapi.yaml") }, { ruleset, cwd })
      expect(results.filter((item) => item.code === "tool-error")).toEqual([])
      expect(results.some((item) => item.tool === "spectral")).toBe(true)
    },
  )

  it("names the ignore files given and reads the files given or found as one tool's configuration", async () => {
    const io = memoryIO({
      [join(CWD, ".spectral.yaml")]: OWN_RULES,
      [join(CWD, "redocly.yaml")]: "extends: []\nrules:\n  operation-summary: error\n",
    })
    const result = await convert({ cwd: CWD, io, ignoreFiles: ["accepted.yaml", join(CWD, "sub", "more.yaml")] })
    expect(result.config.ignoreFiles).toEqual(["accepted.yaml", "sub/more.yaml"])
    expect(result.text).toContain("ignoreFiles:\n  - accepted.yaml\n  - sub/more.yaml\n")
    const found = await convert({ cwd: CWD, io, from: "redocly" })
    expect(found.inputs).toEqual([{ file: "redocly.yaml", tool: "redocly" }])
    const given = await convert({ cwd: CWD, io, files: ["redocly.yaml"], from: "spectral" })
    expect(given.inputs).toEqual([{ file: "redocly.yaml", tool: "spectral" }])
  })

  it("writes declarative rules the configuration loader reads", async () => {
    const io = memoryIO({ [join(CWD, ".spectral.yaml")]: OWN_RULES })
    const result = await convert({ cwd: CWD, files: [], io })
    expect(result.totals).toEqual({
      rules: 2,
      catalog: 0,
      declarative: 2,
      approximate: 0,
      imported: 0,
      unconvertible: 0,
    })
    const file = join(CWD, "aspec-lint.yaml")
    await expect(
      loadRuleset(file, {
        io: { ...io, readFile: (path) => (path === file ? Promise.resolve(result.text) : io.readFile(path)) },
      }),
    ).resolves.toBeDefined()
  })

  it("defaults to the working directory of the process", async () => {
    const context = await convertContext()
    expect(context.cwd).toBe(process.cwd())
  })
})

describe("report entries", () => {
  const entry: ConversionEntry = { file: "a", tool: "spectral", id: "r", outcome: "declarative", target: ["x", "y"] }

  it("rename targets and turn entries without a native target unconvertible", () => {
    expect(
      finalEntry({ file: "a", tool: "spectral", id: "r", outcome: "unconvertible" }, new Map(), new Set()),
    ).toEqual({
      file: "a",
      tool: "spectral",
      id: "r",
      outcome: "unconvertible",
    })
    expect(finalEntry(entry, new Map([["x", "custom-x"]]), new Set())).toMatchObject({ target: ["custom-x", "y"] })
    expect(finalEntry({ ...entry, note: "close" }, new Map(), new Set(["y"]))).toMatchObject({
      outcome: "declarative",
      note: "close; not in the native catalog: y",
    })
    expect(finalEntry(entry, new Map(), new Set(["x", "y"]))).toMatchObject({
      outcome: "unconvertible",
      reason: "no-native-equivalent",
      note: "not in the native catalog: x, y",
    })
  })

  it("count the outcomes", () => {
    expect(totalsOf([entry, { ...entry, outcome: "imported" }])).toEqual({
      rules: 2,
      catalog: 0,
      declarative: 1,
      approximate: 0,
      imported: 1,
      unconvertible: 0,
    })
  })
})
