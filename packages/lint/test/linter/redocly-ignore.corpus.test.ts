// `.redocly.lint-ignore.yaml` import against Redocly CLI 2.87.0 (`REDOCLY_BIN`, default the fast-lint-bench copy;
// skipped without it or without the corpus): Redocly generates the ignore file for `extends: [recommended]` on corpus
// documents; fast-lint, linting with the same `redocly.yaml` (which finds the ignore file next to it), must suppress
// exactly its results whose file, rule and pointer Redocly wrote (Redocly suppresses every problem it wrote), under
// the Redocly profile and, through the catalog aliases, under the native profile; and a file fast-lint generates must
// suppress every result of fast-lint again. A sample by default; FAST_LINT_FULL=1 takes every single-file document
// and the Box and Twilio splits.

import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { aliasTable, loadCatalog } from "../../src/rules/index.ts"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { parseYaml } from "../../src/parse/index.ts"
import { createLinter, type LintOptions, type Result } from "../../src/linter/index.ts"

const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
const FULL = process.env["FAST_LINT_FULL"] === "1"
const REDOCLY =
  process.env["REDOCLY_BIN"] ?? resolve(import.meta.dirname, "../../../../../fast-lint-bench/node_modules/.bin/redocly")

const SAMPLE = [
  "oas-github_com_api_github_com.json",
  "oas-spotify_com.yaml",
  "oas-amazonaws_com_cloudtrail.yaml",
  "aas-v2.6.0-social_media_backend_asyncapi.yaml",
  "multi/oas-twilio_com_api/openapi.yaml",
]

const documents = (): string[] => {
  const names = FULL
    ? [
        ...readdirSync(CORPUS).filter((name) => /\.(ya?ml|json)$/.test(name)),
        "multi/oas-box_com/openapi.json",
        "multi/oas-twilio_com_api/openapi.yaml",
      ]
    : SAMPLE
  return names.map((name) => join(CORPUS, name)).filter((file) => existsSync(file))
}

/** Redocly rules whose problems fast-lint may not report (listed differences). */
const UNUSED_CLASSES = new Set([
  "no-unresolved-refs",
  "no-invalid-media-type-examples",
  "no-invalid-schema-examples",
  "struct",
])

const available = existsSync(REDOCLY) && existsSync(CORPUS)

const work = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-ignore-")))
const files = available ? documents() : []
let written = new Set<string>()

afterAll(() => rmSync(work, { recursive: true, force: true }))

const keyOf = (source: string | undefined, rule: string, pointer: string): string =>
  JSON.stringify([source ?? null, rule, pointer === "" ? "#/" : `#${pointer}`])

/** Redocly's generated file as keys (resolved file, rule id, pointer). */
const readKeys = (dir: string): Set<string> => {
  const data = parseYaml(readFileSync(join(dir, ".redocly.lint-ignore.yaml"), "utf8"), null).data
  const keys = new Set<string>()
  for (const [file, rules] of Object.entries(data as Record<string, Record<string, string[]>>))
    for (const [rule, pointers] of Object.entries(rules))
      for (const pointer of pointers) keys.add(JSON.stringify([resolve(dir, file), rule, pointer]))
  return keys
}

const lintAll = async (options: LintOptions): Promise<Result[]> => {
  const linter = createLinter({ cwd: work, ...options })
  const all: Result[] = []
  for (const file of files) all.push(...(await linter.lint(file)))
  return all
}

/** Union-find over rule ids. */
class Families {
  readonly #parent = new Map<string, string>()

  of(id: string): string {
    const parent = this.#parent.get(id)
    if (parent === undefined || parent === id) return id
    const root = this.of(parent)
    this.#parent.set(id, root)
    return root
  }

  join(a: string, b: string): void {
    this.#parent.set(this.of(a), this.of(b))
  }
}

let redoclyResults: Promise<Result[]> | undefined

/** Every result of fast-lint with the `redocly.yaml` (Redocly profile), the ignore file not applied. */
const redoclyProfile = (): Promise<Result[]> => (redoclyResults ??= lintAll({ applyIgnoreFiles: false }))

beforeAll(() => {
  if (!available) return
  writeFileSync(join(work, "redocly.yaml"), "extends:\n  - recommended\n")
  const run = spawnSync(REDOCLY, ["lint", ...files, "--config", join(work, "redocly.yaml"), "--generate-ignore-file"], {
    cwd: work,
    env: { ...process.env, REDOCLY_TELEMETRY: "off", REDOCLY_SUPPRESS_UPDATE_NOTICE: "true", NO_COLOR: "1" },
    encoding: "utf8",
    maxBuffer: 1 << 28,
  })
  expect(run.status).toBe(0)
  written = readKeys(work)
}, 600_000)

describe.skipIf(!available)("Redocly's ignore file on fast-lint", () => {
  it("suppresses exactly the results Redocly wrote, under the Redocly profile", async () => {
    const all = await redoclyProfile()
    const linter = createLinter({ cwd: work })
    const kept: Result[] = []
    for (const file of files) kept.push(...(await linter.lint(file)))
    const expected = all.filter((result) => written.has(keyOf(result.source, result.code, result.pointer)))
    const keptKeys = new Set(kept.map((result) => keyOf(result.source, result.code, result.pointer)))
    expect(expected.filter((result) => keptKeys.has(keyOf(result.source, result.code, result.pointer)))).toEqual([])
    expect(kept.length).toBe(all.length - expected.length)
    expect(expected.length / Math.max(1, all.length)).toBeGreaterThan(0.99)
    // Redocly's problems aspec lint does not report leave their entries unused: references fast-lint refuses (D-06)
    // and example checks (Redocly's Ajv discriminator and formats), as in the wave 2 differential.
    const report = await linter.suppressions()
    expect(report.suppressed).toBe(expected.length)
    expect(report.unused.filter((entry) => !UNUSED_CLASSES.has(entry.rule))).toEqual([])
  }, 600_000)

  it("suppresses them under the native profile and canonical display ids through the catalog aliases", async () => {
    const redocly = await redoclyProfile()
    const table = aliasTable(await loadCatalog(), "redocly")
    // Redocly id ↔ canonical id, joined into families (one Redocly id over several rules, several ids over one rule).
    const ids = new Map<string, string[]>()
    const family = new Families()
    for (const id of new Set(redocly.map((result) => result.code)))
      for (const { rule } of table.get(id) ?? []) {
        ids.set(rule.id, [...(ids.get(rule.id) ?? []), id])
        family.join(id, rule.id)
      }
    // A aspec-lint.yaml that sets the same catalog rules by canonical id: native profile, canonical result codes.
    const native = join(work, "native")
    mkdirSync(native)
    writeFileSync(
      join(native, "aspec-lint.yaml"),
      `rules:\n${[...ids.keys()].map((id) => `  ${id}: error\n`).join("")}`,
    )
    const options = { cwd: native, ignoreFiles: [join(work, ".redocly.lint-ignore.yaml")] }
    const all = await lintAll({ ...options, applyIgnoreFiles: false })
    const kept = await lintAll(options)
    const matches = (result: Result): boolean =>
      (ids.get(result.code) ?? [result.code]).some((id) => written.has(keyOf(result.source, id, result.pointer)))
    const expected = all.filter(matches)
    expect(kept.filter(matches)).toEqual([])
    expect(kept.length).toBe(all.length - expected.length)
    expect(expected.some((result) => !(ids.get(result.code) ?? []).includes(result.code))).toBe(true)
    // Rules with the same check: a family's native results are at the places of its Redocly-profile results.
    const places = (results: readonly Result[]): Map<string, Set<string>> => {
      const out = new Map<string, Set<string>>()
      for (const result of results) {
        const label = family.of(result.code)
        out.set(label, (out.get(label) ?? new Set()).add(keyOf(result.source, "", result.pointer)))
      }
      return out
    }
    const theirs = places(redocly)
    const ours = places(all)
    const same = (label: string): boolean =>
      [...(ours.get(label) ?? [])].every((key) => theirs.get(label)?.has(key)) &&
      ours.get(label)?.size === theirs.get(label)?.size
    const sameCheck = all.filter((result) => same(family.of(result.code)))
    expect(sameCheck.filter(matches).length / Math.max(1, sameCheck.length)).toBeGreaterThan(0.99)
  }, 600_000)

  it("round trip: a file fast-lint generates suppresses every result", async () => {
    const own = join(work, "own")
    mkdirSync(own)
    writeFileSync(join(own, "redocly.yaml"), "extends:\n  - recommended\n")
    const linter = createLinter({ cwd: own, applyIgnoreFiles: false })
    const linted = []
    for (const document of files) linted.push({ document, results: await linter.lint(document) })
    const { file, problems } = await linter.generateIgnoreFile(linted)
    expect(file).toBe(join(own, ".redocly.lint-ignore.yaml"))
    expect(problems).toBe(linted.flatMap(({ results }) => results).length)
    const again = createLinter({ cwd: own })
    for (const document of files) expect(await again.lint(document)).toEqual([])
    expect((await again.suppressions()).unused).toEqual([])
  }, 600_000)
})
