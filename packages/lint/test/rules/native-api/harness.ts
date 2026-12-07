// Differential harness for the native API rules (C4b): Redocly CLI 2.87.0 (the oracle, outside the workspace) and
// fast-lint with the same Redocly settings compiled through the catalog lint the same files; problems are compared
// by rule, file, pointer, key flag and message.

import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import type { JsonPath, LintResult, Ruleset } from "../../../src/core/index.ts"
import { parseDocument } from "../../../src/parse/index.ts"
import { lint } from "../../../src/engine/index.ts"
import { bundle } from "../../../src/resolve/index.ts"
import { compileCatalog, explicitSettings, loadCatalog, loadNativeImplementations } from "../../../src/rules/index.ts"

export const REDOCLY =
  process.env["FAST_LINT_REDOCLY"] ??
  "/Users/damiryusipov/devProjects/jsProjects/github/fast-lint-bench/node_modules/.bin/redocly"
export const hasRedocly = existsSync(REDOCLY)

/** A problem as both tools are compared: rule, absolute file, path, key flag, message. */
export interface Problem {
  readonly rule: string
  readonly file: string
  readonly path: JsonPath
  readonly onKey: boolean
  readonly message: string
}

export const problemKey = (problem: Problem): string =>
  JSON.stringify([problem.rule, problem.file, problem.path.map(String), problem.onKey, problem.message])

/** Redocly settings: rule id → severity or `{ severity, ...options }`. */
export type RedoclyRules = Readonly<Record<string, string | Readonly<Record<string, unknown>>>>

const unescape = (segment: string): string => {
  const text = segment.replaceAll("~1", "/").replaceAll("~0", "~")
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

const pointerPath = (pointer: string | undefined): JsonPath =>
  pointer === undefined || pointer === "#/" || pointer === "#"
    ? []
    : pointer.replace(/^#\//, "").split("/").map(unescape)

interface RedoclyLocation {
  readonly source: { readonly ref: string }
  readonly pointer?: string
  readonly reportOnKey?: boolean
}

interface RedoclyProblem {
  readonly ruleId: string
  readonly message: string
  readonly location: readonly RedoclyLocation[]
}

/** The concatenated JSON objects Redocly prints for several APIs. */
const parseObjects = (text: string): { problems: RedoclyProblem[] }[] =>
  text
    .split(/\n\}\{\n/)
    .map(
      (part, i, all) =>
        JSON.parse(`${i > 0 ? "{" : ""}${part}${i < all.length - 1 ? "}" : ""}`) as { problems: RedoclyProblem[] },
    )

const toProblem = (cwd: string, problem: RedoclyProblem): Problem => {
  const location = problem.location[0]
  return {
    rule: problem.ruleId,
    file: resolve(cwd, location?.source.ref ?? ""),
    path: pointerPath(location?.pointer),
    onKey: location?.reportOnKey === true,
    message: problem.message,
  }
}

/** Redocly's problems, and the files it could not process (it stops at the first: the rest is linted again). */
export interface RedoclyOutcome {
  readonly problems: Problem[]
  readonly failed: string[]
}

const FAILED = /Something went wrong when processing (.+?):\n/

/** Redocly's problems for files linted with the given rules (and nothing else: `extends: []`). */
export const redoclyRun = (files: readonly string[], rules: RedoclyRules, cwd: string): RedoclyOutcome => {
  const dir = mkdtempSync(join(tmpdir(), "fast-lint-c4b-"))
  const config = join(dir, "redocly.yaml")
  writeFileSync(config, JSON.stringify({ extends: [], rules }))
  const problems: Problem[] = []
  const failed: string[] = []
  let remaining = [...files]
  while (remaining.length > 0) {
    const run = spawnSync(
      REDOCLY,
      ["lint", "--config", config, "--format", "json", "--max-problems", "1000000", ...remaining],
      {
        cwd,
        encoding: "utf8",
        env: { ...process.env, REDOCLY_TELEMETRY: "off" },
        maxBuffer: 1 << 30,
      },
    )
    if (run.stdout.trim() !== "")
      for (const { problems: list } of parseObjects(run.stdout))
        problems.push(...list.map((item) => toProblem(cwd, item)))
    const failure = FAILED.exec(run.stderr)?.[1]
    if (failure === undefined) break
    const index = remaining.findIndex((file) => resolve(cwd, file) === resolve(cwd, failure))
    failed.push(resolve(cwd, failure))
    remaining = index < 0 ? [] : remaining.slice(index + 1)
  }
  return { problems, failed }
}

const severityOf = (setting: RedoclyRules[string]): unknown =>
  typeof setting === "string" ? setting : setting["severity"]
const optionsOf = (setting: RedoclyRules[string]): Record<string, unknown> => {
  if (typeof setting === "string") return {}
  const { severity: _severity, ...options } = setting
  return options
}

/** Redocly settings compiled through the catalog with the native implementations. */
export const compileRedocly = async (
  rules: RedoclyRules,
  dialect: "redocly" | "native" = "redocly",
): Promise<Ruleset> => {
  const catalog = await loadCatalog(["api"])
  const settings = Object.entries(rules).flatMap(
    ([id, setting]) =>
      explicitSettings(catalog, dialect, id, {
        severity: severityOf(setting),
        options: optionsOf(setting),
        layer: "redocly.yaml",
      }) ?? [],
  )
  return compileCatalog({ catalog, settings, implementations: await loadNativeImplementations() }).ruleset
}

const readText = (uri: string): Promise<string> => Promise.resolve(readFileSync(uri, "utf8"))

/** fast-lint's results for one entry file with a compiled ruleset. */
export const fastResults = async (file: string, ruleset: Ruleset): Promise<LintResult[]> => {
  const bundled = await bundle(parseDocument(readFileSync(file, "utf8"), file), {
    readFile: readText,
    parse: (content, uri) => parseDocument(content, uri, { referenced: true }),
  })
  const codes = new Set(Object.values(ruleset.rules).map((rule) => rule.code ?? rule.name))
  return (await lint(bundled, ruleset, { referenceDiagnostics: "none" })).filter((result) => codes.has(result.code))
}

export const fastRun = async (file: string, ruleset: Ruleset): Promise<Problem[]> =>
  (await fastResults(file, ruleset)).map((result) => ({
    rule: result.code,
    file: result.source ?? file,
    path: result.path,
    onKey: result.onKey === true,
    message: result.message,
  }))

export interface Comparison {
  readonly redocly: number
  readonly fast: number
  readonly matched: number
  readonly missing: Problem[]
  readonly extra: Problem[]
}

/** Problems compared as sets (fast-lint de-duplicates by fingerprint; Redocly's repeats are counted once). */
export const compare = (expected: readonly Problem[], actual: readonly Problem[]): Comparison => {
  const want = new Map(expected.map((problem) => [problemKey(problem), problem]))
  const got = new Map(actual.map((problem) => [problemKey(problem), problem]))
  const missing = [...want].filter(([key]) => !got.has(key)).map(([, problem]) => problem)
  const extra = [...got].filter(([key]) => !want.has(key)).map(([, problem]) => problem)
  return { redocly: want.size, fast: got.size, matched: want.size - missing.length, missing, extra }
}

export const workDir = (file: string): string => dirname(file)
