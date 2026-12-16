// The ignore files of a linter: which are read, the results their entries suppress by exact document, rule and
// pointer, the report of what they did, and the generation of an ignore file from results.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import type { IgnoreFile } from "../../src/config/index.ts"
import { ignoreFilePaths, Ignores, loadIgnores, newStats } from "../../src/linter/ignore.ts"
import { createLinter } from "../../src/linter/lint.ts"
import { asLoaded } from "../../src/linter/builtin.ts"
import type { Choice } from "../../src/linter/select.ts"

const base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-ignore-")))
afterAll(() => rmSync(base, { recursive: true, force: true }))

const API = 'openapi: 3.0.3\ninfo:\n  title: t\n  version: "1"\npaths: {}\n'

/** A directory with an API missing its contact and license, linted by a configuration that requires both. */
const project = (name: string, files: Readonly<Record<string, string>> = {}): string => {
  const directory = join(base, name)
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, "api.yaml"), API)
  writeFileSync(join(directory, "aspec-lint.yaml"), "rules:\n  info-contact: error\n  info-license: error\n")
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(directory, file, ".."), { recursive: true })
    writeFileSync(join(directory, file), text)
  }
  return directory
}

const codes = (results: readonly { readonly code: string }[]): string[] => results.map((result) => result.code).sort()

const fileOf = (file: string, sources: readonly string[]): IgnoreFile => ({
  file,
  notes: [],
  entries: sources.map((source, index) => ({
    ignoreFile: file,
    file: source,
    source,
    rule: `r${String(index)}`,
    pointer: "#",
    suppression: { source, path: [], rules: [`r${String(index)}`] },
  })),
})

const loaded = (source: string | null, ignoreFiles?: readonly string[]): Choice => ({
  kind: "loaded",
  loaded: {
    ...asLoaded({ rules: {}, formats: [], parserOptions: { duplicateKeys: 0 } } as never),
    source,
    ...(ignoreFiles === undefined ? {} : { ignoreFiles }),
  },
})

describe("finding the ignore files", () => {
  it("takes the option, else the configuration's list, else the one next to the configuration file, else in cwd", () => {
    expect(ignoreFilePaths({ cwd: "/w", ignoreFiles: ["a.yaml", "/b.yaml"] }, loaded("/c/aspec-lint.yaml"))).toEqual([
      "/w/a.yaml",
      "/b.yaml",
    ])
    expect(ignoreFilePaths({ cwd: "/w" }, loaded("/c/aspec-lint.yaml", ["/c/named.yaml"]))).toEqual(["/c/named.yaml"])
    expect(ignoreFilePaths({ cwd: "/w" }, loaded("/c/aspec-lint.yaml"))).toEqual(["/c/.aspec-lint-ignore.yaml"])
    const tools: Choice = {
      kind: "tools",
      tools: [{ tool: "redocly", origin: "/t/redocly.yaml", file: "/t/redocly.yaml" }],
    }
    expect(ignoreFilePaths({ cwd: "/w" }, tools)).toEqual(["/t/.aspec-lint-ignore.yaml"])
    expect(ignoreFilePaths({ cwd: "/w" }, loaded(null))).toEqual(["/w/.aspec-lint-ignore.yaml"])
    expect(ignoreFilePaths({ cwd: "/w" }, loaded("https://example.com/aspec-lint.yaml"))).toEqual([
      "/w/.aspec-lint-ignore.yaml",
    ])
    expect(ignoreFilePaths({ cwd: "/w" }, undefined)).toEqual(["/w/.aspec-lint-ignore.yaml"])
    expect(ignoreFilePaths({ cwd: "/w", discover: false }, undefined)).toEqual([])
    expect(ignoreFilePaths({ cwd: "/w", ignoreFiles: [] }, undefined)).toEqual([])
  })

  it("reads the files that exist, with their notes", async () => {
    const directory = project("read", { ".aspec-lint-ignore.yaml": "api.yaml: [r]\n" })
    const ignores = await loadIgnores(
      { cwd: directory, ignoreFiles: [".aspec-lint-ignore.yaml", "missing.yaml"] },
      undefined,
    )
    expect(ignores.paths).toEqual([join(directory, ".aspec-lint-ignore.yaml"), join(directory, "missing.yaml")])
    expect(ignores.report()).toEqual({
      files: [join(directory, ".aspec-lint-ignore.yaml")],
      entries: 0,
      suppressed: 0,
      unused: [],
      notes: [`${join(directory, ".aspec-lint-ignore.yaml")}: line 1: "api.yaml": not a mapping of rules to pointers`],
    })
  })
})

describe("the suppressions of a linter", () => {
  it("apply each distinct entry once, keyed for the result cache; none when not applied", () => {
    const file = fileOf("/i.yaml", ["/a.yaml", "/b.yaml"])
    const ignores = new Ignores(["/i.yaml"], [file, file], true)
    expect(ignores.suppressions).toHaveLength(2)
    expect(ignores.key).toContain("ignore")
    const off = new Ignores(["/i.yaml"], [file], false)
    expect(off.suppressions).toEqual([])
    expect(off.key).toBe("")
    expect(new Ignores([], [], true).key).toBe("")
  })

  it("count what runs suppressed and report the entries that suppressed nothing in the files linted", () => {
    const file = fileOf("/i.yaml", ["/a.yaml", "/b.yaml", "/c.yaml"])
    const ignores = new Ignores(["/i.yaml"], [file], true)
    const tally = { used: new Set<string>(), suppressed: 0 }
    const [first] = ignores.suppressions
    ignores.collect({ ...newStats(), usedSuppressions: [first!, { path: [], rules: [] }], suppressed: 2 }, tally)
    ignores.collect(newStats(), tally)
    expect(tally.suppressed).toBe(2)
    ignores.account("/a.yaml", [], { used: [...tally.used], suppressed: tally.suppressed })
    ignores.account(
      undefined,
      [
        {
          code: "x",
          message: "",
          path: [],
          severity: 0,
          source: "/b.yaml",
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
          pointer: "",
        },
        {
          code: "x",
          message: "",
          path: [],
          severity: 0,
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
          pointer: "",
        },
      ],
      undefined,
    )
    const report = ignores.report()
    expect(report.suppressed).toBe(2)
    expect(report.entries).toBe(3)
    expect(report.unused).toEqual([
      { ignoreFile: "/i.yaml", file: "/b.yaml", source: "/b.yaml", rule: "r1", pointer: "#" },
    ])
  })
})

describe("linting with an ignore file", () => {
  it("suppresses results at exactly the entries' document, rule and pointer", async () => {
    const directory = project("lint", {
      ".aspec-lint-ignore.yaml":
        "api.yaml:\n  info-contact: ['#/info']\n  info-license: ['#/info/license']\nother.yaml:\n  info-contact: ['#/info']\n",
    })
    const linter = createLinter({ cwd: directory })
    expect(codes(await linter.lint(join(directory, "api.yaml")))).toEqual(["info-license"])
    const report = await linter.suppressions()
    expect(report.suppressed).toBe(1)
    expect(report.unused.map((entry) => entry.pointer)).toEqual(["#/info/license"])
  })

  it("reads none with an empty list and suppresses nothing when not applied", async () => {
    const directory = project("off", { ".aspec-lint-ignore.yaml": "api.yaml:\n  info-contact: ['#/info']\n" })
    expect(codes(await createLinter({ cwd: directory, ignoreFiles: [] }).lint(join(directory, "api.yaml")))).toEqual([
      "info-contact",
      "info-license",
    ])
    const off = createLinter({ cwd: directory, applyIgnoreFiles: false })
    expect(codes(await off.lint(join(directory, "api.yaml")))).toHaveLength(2)
    expect((await off.suppressions()).entries).toBe(1)
  })

  it("reads the ignore files the configuration names instead of the one found", async () => {
    const directory = project("named", {
      "aspec-lint.yaml": "rules:\n  info-contact: error\n  info-license: error\nignoreFiles: [ignore/named.yaml]\n",
      "ignore/named.yaml": "../api.yaml:\n  info-license: ['#/info']\n",
      ".aspec-lint-ignore.yaml": "api.yaml:\n  info-contact: ['#/info']\n",
    })
    expect(codes(await createLinter({ cwd: directory }).lint(join(directory, "api.yaml")))).toEqual(["info-contact"])
  })

  it("accounts runs answered by the result cache", async () => {
    const directory = project("cached", { ".aspec-lint-ignore.yaml": "api.yaml:\n  info-contact: ['#/info']\n" })
    const cache = join(directory, ".cache")
    for (let run = 0; run < 2; run += 1) {
      const linter = createLinter({ cwd: directory, cache })
      expect(codes(await linter.lint(join(directory, "api.yaml")))).toEqual(["info-license"])
      expect((await linter.suppressions()).suppressed).toBe(1)
    }
  })
})

describe("generating an ignore file", () => {
  it("writes every result next to the configuration; the next lint reports nothing", async () => {
    const directory = project("generate", { ".aspec-lint-ignore.yaml": "kept.yaml:\n  r: ['#']\n" })
    const linter = createLinter({ cwd: directory, applyIgnoreFiles: false })
    const results = await linter.lint(join(directory, "api.yaml"))
    expect(await linter.generateIgnoreFile([{ document: "api.yaml", results }])).toEqual({
      file: join(directory, ".aspec-lint-ignore.yaml"),
      problems: 2,
    })
    expect(readFileSync(join(directory, ".aspec-lint-ignore.yaml"), "utf8")).toBe(
      'api.yaml:\n  info-contact:\n    - "#/info"\n  info-license:\n    - "#/info"\nkept.yaml:\n  r:\n    - "#"\n',
    )
    expect(await createLinter({ cwd: directory }).lint(join(directory, "api.yaml"))).toEqual([])
  })

  it("writes into cwd without a configuration file or an ignore file path", async () => {
    const directory = join(base, "plain")
    mkdirSync(directory)
    writeFileSync(join(directory, "api.yaml"), API)
    const linter = createLinter({ cwd: directory, ruleset: "aspec:all", discover: false })
    const results = await linter.lint(join(directory, "api.yaml"))
    const written = await linter.generateIgnoreFile([{ document: "api.yaml", results }])
    expect(written.file).toBe(join(directory, ".aspec-lint-ignore.yaml"))
    expect(written.problems).toBe(results.filter((result) => result.source !== undefined).length)
  })

  it("rejects when the ignore file cannot be read or holds what it cannot read", async () => {
    const directory = project("broken", { "bad.yaml": "api.yaml: [r]\n" })
    const linter = createLinter({ cwd: directory, ignoreFiles: ["bad.yaml"] })
    await expect(linter.generateIgnoreFile([])).rejects.toMatchObject({ code: "unsupported-input" })
    const folder = createLinter({ cwd: directory, ignoreFiles: ["."] })
    await expect(folder.generateIgnoreFile([])).rejects.toMatchObject({ code: "EISDIR" })
    // without cwd: the ignore file by its absolute path
    const absolute = createLinter({ ignoreFiles: [join(directory, "bad.yaml")], ruleset: "aspec:all", discover: false })
    await expect(absolute.generateIgnoreFile([])).rejects.toMatchObject({ code: "unsupported-input" })
  })
})
