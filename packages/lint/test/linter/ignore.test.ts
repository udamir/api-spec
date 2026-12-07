// Ignore files through the linter: found next to `redocly.yaml` (else in `cwd`), applied with Redocly's exact
// pointers and alias-aware rule ids, accounted over own runs, cache hits and worker replies, and generated as Redocly's
// `--generate-ignore-file` does.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { LoadedRuleset } from "../../src/config/index.ts"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { ignoreFilePaths, Ignores } from "../../src/linter/ignore.ts"
import { createLinter } from "../../src/linter/lint.ts"
import type { Choice } from "../../src/linter/select.ts"
import type { LintOptions, Result } from "../../src/linter/types.ts"

let base = ""

const API = (title: string) => `openapi: 3.0.3
info:
  title: ${title}
  version: "1"
paths:
  /pets:
    get:
      responses:
        "200":
          description: ok
    post:
      operationId: addPet
      responses:
        "200":
          description: ok
`

const REDOCLY = "rules:\n  operation-summary: error\n  operation-operationId: error\n  security-defined: off\n"

const IGNORE = `# accepted
a.yaml:
  operation-summary:
    - '#/paths/~1pets/get/summary'
    - '#/paths/~1pets/nope'
    - '/paths/~1pets/get/summary'
  operation-operationId:
    - '#/paths/~1pets/get/operationId'
other.yaml:
  operation-summary:
    - '#/paths/~1x/get/summary'
broken.yaml: 3
`

const write = (files: Record<string, string>): void => {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(base, name), text)
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-ignore-")))
  mkdirSync(join(base, "plain"))
  write({
    "redocly.yaml": REDOCLY,
    ".redocly.lint-ignore.yaml": IGNORE,
    "a.yaml": API("a"),
    "b.yaml": API("b"),
    "plain/a.yaml": API("plain"),
  })
})

afterAll(() => rmSync(base, { recursive: true, force: true }))

const brief = (results: readonly Result[]): string[] => results.map((result) => `${result.code} ${result.pointer}`)

const SUMMARY = "operation-summary /paths/~1pets/post/summary"

const loaded = (files: string[]): Choice => ({ kind: "loaded", loaded: { files } as unknown as LoadedRuleset })

describe("finding ignore files", () => {
  it("takes the given list, else the files next to the configuration's redocly.yaml, else the one in cwd", () => {
    expect(ignoreFilePaths({ cwd: "/w", ignoreFiles: ["x.yaml", "/abs.yaml"] }, undefined)).toEqual([
      "/w/x.yaml",
      "/abs.yaml",
    ])
    const files = ["/c/redocly.yaml", "/c/base.yaml", "/d/redocly.yaml", "/c/redocly.yaml", "https://h/redocly.yaml"]
    expect(ignoreFilePaths({ cwd: "/w" }, loaded(files))).toEqual([
      "/c/.redocly.lint-ignore.yaml",
      "/d/.redocly.lint-ignore.yaml",
    ])
    expect(ignoreFilePaths({ cwd: "/w" }, loaded(["/c/.spectral.yaml"]))).toEqual(["/w/.redocly.lint-ignore.yaml"])
    expect(ignoreFilePaths({ cwd: "/w" }, { kind: "protoapi" })).toEqual(["/w/.redocly.lint-ignore.yaml"])
    expect(ignoreFilePaths({ cwd: "/w", discover: false }, undefined)).toEqual([])
  })

  it("has no key and nothing to apply without entries", () => {
    const none = new Ignores([], [], true)
    expect([none.key, none.suppressions]).toEqual(["", []])
    expect(none.report()).toEqual({ files: [], entries: 0, suppressed: 0, unused: [], notes: [] })
  })
})

describe("applying ignore files", () => {
  it("suppresses results at exactly the entries' pointers and reports what suppressed nothing", async () => {
    const linter = createLinter({ cwd: base })
    expect(brief(await linter.lint("a.yaml"))).toEqual([SUMMARY])
    expect(brief(await linter.lint({ text: API("t"), source: "t.yaml" }))).toHaveLength(3)
    const report = await linter.suppressions()
    expect(report).toMatchObject({ files: [join(base, ".redocly.lint-ignore.yaml")], entries: 4, suppressed: 2 })
    expect(report.unused).toEqual([
      {
        ignoreFile: join(base, ".redocly.lint-ignore.yaml"),
        file: "a.yaml",
        source: join(base, "a.yaml"),
        rule: "operation-summary",
        pointer: "#/paths/~1pets/nope",
      },
    ])
    expect(report.notes).toEqual([
      `${join(base, ".redocly.lint-ignore.yaml")}: 'broken.yaml' maps to number, not to rule ids: ignored`,
    ])
  })

  it("matches the rule by its catalog id under the native profile", async () => {
    const results = await createLinter({ cwd: base, compat: "native" }).lint("a.yaml")
    expect(results.map((result) => result.code)).toEqual(["operation-summary"])
    const many = createLinter({ cwd: base, compat: "native", workers: 2 }).lintFiles(["a.yaml", "b.yaml"])
    expect((await many.next()).value).toEqual(results)
  })

  it("reads none with an empty list, or the given files; applies none when told not to", async () => {
    expect(await createLinter({ cwd: base, ignoreFiles: [] }).lint("a.yaml")).toHaveLength(3)
    expect(await createLinter({ cwd: base, applyIgnoreFiles: false }).lint("a.yaml")).toHaveLength(3)
    const given = createLinter({ cwd: join(base, "plain"), ruleset: "../redocly.yaml", ignoreFiles: ["../none.yaml"] })
    expect(await given.lint("a.yaml")).toHaveLength(3)
    expect((await given.suppressions()).files).toEqual([])
    const discovered = createLinter({ cwd: join(base, "plain"), ruleset: join(base, "redocly.yaml") })
    expect(await discovered.lint(join(base, "a.yaml"))).toHaveLength(1)
  })

  it("accounts runs answered by the result cache and by worker processes", async () => {
    const cached: LintOptions = { cwd: base, cache: join(base, ".cache"), workers: 2 }
    const inputs = ["a.yaml", "b.yaml", "a.yaml"]
    for (const [round, options] of [cached, cached, { cwd: base, workers: 2 }].entries()) {
      const linter = createLinter(options)
      const all: Result[] = []
      for await (const results of linter.lintFiles(inputs)) all.push(...results)
      expect([round, all.length]).toEqual([round, 1 + 3 + 1])
      const report = await linter.suppressions()
      expect([report.suppressed, report.unused.map((entry) => entry.pointer)]).toEqual([4, ["#/paths/~1pets/nope"]])
    }
  })
})

describe("generating an ignore file", () => {
  it("writes every result next to redocly.yaml, keeping other files' entries; the next lint reports nothing", async () => {
    const dir = join(base, "gen")
    mkdirSync(dir)
    writeFileSync(join(dir, "redocly.yaml"), REDOCLY)
    writeFileSync(join(dir, "a.yaml"), API("a"))
    writeFileSync(join(dir, ".redocly.lint-ignore.yaml"), "a.yaml:\n  x: ['#/old']\nkept.yaml:\n  x: ['#/']\n")
    const linter = createLinter({ cwd: dir, applyIgnoreFiles: false })
    const results = await linter.lint("a.yaml")
    expect(await linter.generateIgnoreFile([{ document: "a.yaml", results }])).toEqual({
      file: join(dir, ".redocly.lint-ignore.yaml"),
      problems: 3,
    })
    expect(readFileSync(join(dir, ".redocly.lint-ignore.yaml"), "utf8").split("\n").slice(2).join("\n")).toBe(
      [
        "kept.yaml:",
        "  x:",
        "    - '#/'",
        "a.yaml:",
        "  operation-operationId:",
        "    - '#/paths/~1pets/get/operationId'",
        "  operation-summary:",
        "    - '#/paths/~1pets/get/summary'",
        "    - '#/paths/~1pets/post/summary'",
        "",
      ].join("\n"),
    )
    expect(await createLinter({ cwd: dir }).lint("a.yaml")).toEqual([])
  })

  it("writes the first given ignore file, documents relative to the process's directory", async () => {
    const target = join(base, "given", "ignore.yaml")
    mkdirSync(join(base, "given"))
    const linter = createLinter({ ruleset: join(base, "redocly.yaml"), ignoreFiles: [target], applyIgnoreFiles: false })
    const document = join(base, "a.yaml")
    const generated = await linter.generateIgnoreFile([{ document, results: await linter.lint(document) }])
    expect(generated).toEqual({ file: target, problems: 3 })
    expect(readFileSync(target, "utf8")).toContain("../a.yaml:\n")
  })

  it("writes into cwd without a redocly.yaml or ignore file path", async () => {
    const dir = join(base, "empty")
    mkdirSync(dir)
    writeFileSync(join(dir, "a.yaml"), API("a"))
    const linter = createLinter({ cwd: dir, ruleset: join(base, "redocly.yaml"), discover: false, ignoreFiles: [] })
    const generated = await linter.generateIgnoreFile([{ document: "a.yaml", results: await linter.lint("a.yaml") }])
    expect(generated).toEqual({ file: join(dir, ".redocly.lint-ignore.yaml"), problems: 3 })
  })
})
