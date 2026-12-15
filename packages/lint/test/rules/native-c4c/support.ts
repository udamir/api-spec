// Test support for the native rules of stage C4c (`src/rules` `native/schema`, `native/asyncapi`): rulesets
// compiled from Redocly or canonical rule settings through the catalog with its native implementations
// (`loadNativeImplementations`, the wired path), linting through the engine, and Redocly CLI 2.87.0 as the oracle.

import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import type { LintResult, Ruleset } from "../../../src/core/index.ts"
import type { RedoclyCase } from "./convert-redocly-tests.ts"
import { lint, type LintOptions } from "../../../src/engine/index.ts"
import { parseDocument } from "../../../src/parse/index.ts"
import { bundle } from "../../../src/resolve/index.ts"
import { NATIVE_GROUPS, type NativeRuleImplementation } from "../../../src/rules/native/index.ts"
import {
  compileCatalog,
  explicitSettings,
  loadCatalog,
  loadNativeImplementations,
  type Catalog,
  type CellSetting,
} from "../../../src/rules/index.ts"

/** The rules of stage C4c by canonical id. */
export const C4C_RULES: Readonly<Record<string, NativeRuleImplementation>> = {
  ...NATIVE_GROUPS.schema,
  ...NATIVE_GROUPS.asyncapi,
}

let catalog: Promise<Catalog> | undefined
export const theCatalog = (): Promise<Catalog> => (catalog ??= loadCatalog(["api"]))

/** A rule setting as `redocly.yaml` or `fast-lint.yaml` writes it: a severity, or `{ severity, ...options }`. */
export type RuleSetting = string | { readonly severity: string; readonly [option: string]: unknown }

/** The ruleset of `rules` written in a configuration of `dialect` (`redocly`, or `native` for canonical ids). */
export const compiled = async (
  dialect: "redocly" | "native",
  rules: Readonly<Record<string, RuleSetting>>,
): Promise<{ ruleset: Ruleset; missing: number }> => {
  const data = await theCatalog()
  const settings: CellSetting[] = []
  for (const [id, setting] of Object.entries(rules)) {
    const { severity, ...options } = typeof setting === "string" ? { severity: setting } : setting
    const cells = explicitSettings(data, dialect, id, { severity, options, layer: "test" })
    if (cells === undefined) throw new Error(`unknown rule ${id}`)
    settings.push(...cells)
  }
  const result = compileCatalog({ catalog: data, settings, implementations: await loadNativeImplementations() })
  return { ruleset: result.ruleset, missing: result.missing.length }
}

const readText = (uri: string): Promise<string> => readFile(uri, "utf8")

/** Lints a file (references followed from disk) with a ruleset, without Spectral's reference diagnostics. */
export const lintFile = async (ruleset: Ruleset, file: string, options: LintOptions = {}): Promise<LintResult[]> => {
  const bundled = await bundle(parseDocument(await readText(file), file), {
    readFile: readText,
    parse: (content, uri) => parseDocument(content, uri, { referenced: true }),
  })
  return lint(bundled, ruleset, { referenceDiagnostics: "none", ...options })
}

/** A problem as compared: rule code, file, JSON pointer (`#/a/b`), message, key flag. */
export interface Problem {
  readonly rule: string
  readonly file: string
  readonly pointer: string
  readonly message: string
}

const escape = (segment: string | number): string => String(segment).replaceAll("~", "~0").replaceAll("/", "~1")

export const pointerOf = (path: readonly (string | number)[]): string => `#/${path.map(escape).join("/")}`

export const fromResult = (result: LintResult): Problem => ({
  rule: result.code,
  file: result.source ?? "",
  pointer: pointerOf(result.path),
  message: result.message,
})

export const REDOCLY = resolve(import.meta.dirname, "../../../../../../fast-lint-bench/node_modules/.bin/redocly")
export const hasRedocly = existsSync(REDOCLY)

interface RedoclyJson {
  readonly problems?: readonly {
    readonly ruleId: string
    readonly message: string
    readonly location: readonly { readonly source: { readonly ref: string }; readonly pointer?: string }[]
  }[]
}

/** Redocly's pointer with each segment decoded the way the comparison encodes it. */
const normalPointer = (pointer: string): string =>
  pointerOf(
    pointer
      .replace(/^#\/?/, "")
      .split("/")
      .filter((segment, _index, all) => !(all.length === 1 && segment === ""))
      .map((segment) => decodeURIComponent(segment).replaceAll("~1", "/").replaceAll("~0", "~")),
  )

/** The top-level JSON values of a text holding several in a row (Redocly writes one report per file). */
const jsonValues = (text: string): unknown[] => {
  const values: unknown[] = []
  let depth = 0
  let start = -1
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === "\\") i++
      else if (ch === '"') quoted = false
    } else if (ch === '"') quoted = true
    else if (ch === "{") {
      if (depth++ === 0) start = i
    } else if (ch === "}" && --depth === 0) values.push(JSON.parse(text.slice(start, i + 1)))
  }
  return values
}

/** Runs Redocly CLI with `rules` on the files (one process); the problems of every file. */
export const runRedocly = (files: readonly string[], rules: Readonly<Record<string, RuleSetting>>): Problem[] => {
  const dir = mkdtempSync(join(tmpdir(), "c4c-redocly-"))
  const config = join(dir, "redocly.yaml")
  writeFileSync(
    config,
    `rules:\n${Object.entries(rules)
      .map(([id, s]) => `  ${id}: ${JSON.stringify(s)}`)
      .join("\n")}\n`,
  )
  const run = spawnSync(
    REDOCLY,
    ["lint", "--format", "json", "--max-problems", "10000000", "--config", config, ...files],
    {
      env: { ...process.env, REDOCLY_TELEMETRY: "off", REDOCLY_SUPPRESS_UPDATE_NOTICE: "true", NO_COLOR: "1" },
      encoding: "utf8",
      maxBuffer: 1 << 30,
    },
  )
  const problems: Problem[] = []
  for (const json of jsonValues(run.stdout) as RedoclyJson[]) {
    for (const problem of json.problems ?? []) {
      const location = problem.location[0]
      if (location === undefined) continue
      problems.push({
        rule: problem.ruleId,
        file: resolve(location.source.ref),
        pointer: normalPointer(location.pointer ?? "#/"),
        message: problem.message,
      })
    }
  }
  return problems
}

const problemKey = (problem: Problem): string =>
  `${problem.rule}\u0000${problem.file}\u0000${problem.pointer}\u0000${problem.message}`

/** Multiset differences: problems only one side has. */
export const differences = (
  expected: readonly Problem[],
  actual: readonly Problem[],
): { missing: Problem[]; extra: Problem[] } => {
  const pool = new Map<string, number>()
  for (const problem of actual) pool.set(problemKey(problem), (pool.get(problemKey(problem)) ?? 0) + 1)
  const missing: Problem[] = []
  for (const problem of expected) {
    const count = pool.get(problemKey(problem)) ?? 0
    if (count === 0) missing.push(problem)
    else pool.set(problemKey(problem), count - 1)
  }
  const extra = actual.filter((problem) => {
    const count = pool.get(problemKey(problem)) ?? 0
    if (count === 0) return false
    pool.set(problemKey(problem), count - 1)
    return true
  })
  return { missing, extra }
}

/** Writes a document to a fresh temporary file. */
export const tempFile = (name: string, text: string): string => {
  const file = join(mkdtempSync(join(tmpdir(), "c4c-doc-")), name)
  writeFileSync(file, text)
  return file
}

const parsed = new Map<string, unknown>()

/** The pointer of the deepest existing node on a pointer's path in a file (a missing member's closest node). */
export const closest = (file: string, pointer: string): string => {
  let data = parsed.get(file)
  if (data === undefined) {
    data = parseDocument(readFileSync(file, "utf8"), file).data
    parsed.set(file, data)
  }
  const path: string[] = []
  let value = data
  for (const segment of pointer
    .replace(/^#\/?/, "")
    .split("/")
    .filter((item) => item !== "")) {
    const key = segment.replaceAll("~1", "/").replaceAll("~0", "~")
    if (typeof value !== "object" || value === null || !Object.hasOwn(value, key)) break
    value = (value as Record<string, unknown>)[key]
    path.push(key)
  }
  return pointerOf(path)
}

/** Problems of the composite `security-defined` that other catalog rules implement (operations). */
const otherFacet = (problem: Omit<Problem, "file">): boolean =>
  problem.rule === "security-defined" && !/^#\/(?:components\/)?servers\//.test(problem.pointer)

/** The codes the case's rules compile to with a C4c implementation (other rules, e.g. `struct`, are not compared). */
const c4cCodes = (ruleset: Ruleset): Set<string> =>
  new Set(
    Object.values(ruleset.rules)
      .filter((rule) => rule.canonical !== undefined && Object.hasOwn(C4C_RULES, rule.canonical))
      .map((rule) => rule.code ?? rule.name),
  )

/** The differences between a converted or recorded Redocly case and the C4c rules' problems on its document. */
export const redoclyCaseOutcome = async (test: RedoclyCase): Promise<{ missing: Problem[]; extra: Problem[] }> => {
  const { ruleset } = await compiled("redocly", test.rules as Record<string, RuleSetting>)
  const codes = c4cCodes(ruleset)
  const compared = (problem: Omit<Problem, "file">): boolean => codes.has(problem.rule) && !otherFacet(problem)
  const file = tempFile("doc.yaml", test.document)
  const actual = (await lintFile(ruleset, file)).map(fromResult).filter(compared)
  const expected = test.expected.filter(compared).map((problem) => ({ ...problem, file }))
  return differences(expected, actual)
}
