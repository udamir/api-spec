// The Redocly corpus differential (roadmap C5): every document of the reference corpus (OpenAPI 2.0, 3.x, AsyncAPI 2
// and 3, the Box and Twilio splits) and Redocly's e2e lint documents, linted with a `redocly.yaml` that extends one of
// Redocly's presets, by Redocly CLI 2.87.0 (the oracle, `REDOCLY_TELEMETRY=off`) and by the fast-lint library. Problems
// are compared as distinct sets by rule, severity, file, pointer and message (D-107: order is not compared). Used by
// `scripts/redocly-e2e.ts` (report) and `packages/fast-lint/test/redocly-presets.corpus.test.ts` (FAST_LINT_FULL=1).

import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { createLinter } from "../../src/linter/index.ts"

export const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
export const E2E =
  process.env["REDOCLY_E2E"] ??
  "/Users/damiryusipov/devProjects/jsProjects/github/fast-linter-test-corpus/redocly-cli/tests/e2e/lint"
export const REDOCLY =
  process.env["REDOCLY_BIN"] ?? resolve(import.meta.dirname, "../../../../../fast-lint-bench/node_modules/.bin/redocly")

/** Redocly's presets. */
export const PRESETS = ["minimal", "recommended", "recommended-strict", "all", "spec"] as const
export type Preset = (typeof PRESETS)[number]

const SPLITS = ["multi/oas-box_com/openapi.json", "multi/oas-twilio_com_api/openapi.yaml"]
const API = /^(?:openapi|swagger|asyncapi)\s*:|^\s*"(?:openapi|swagger|asyncapi)"\s*:/m

/** The corpus documents: every single-file document and the two splits. */
export const corpusFiles = (): string[] =>
  existsSync(CORPUS)
    ? [
        ...readdirSync(CORPUS)
          .filter((name) => /\.(ya?ml|json)$/.test(name))
          .sort()
          .map((name) => join(CORPUS, name)),
        ...SPLITS.map((name) => join(CORPUS, name)),
      ]
    : []

/** The OpenAPI and AsyncAPI documents at the top of each of Redocly's e2e lint directories. */
export const e2eFiles = (): string[] =>
  existsSync(E2E)
    ? readdirSync(E2E)
        .filter((name) => statSync(join(E2E, name)).isDirectory())
        .sort()
        .flatMap((dir) =>
          readdirSync(join(E2E, dir))
            .filter((name) => /\.(ya?ml|json)$/.test(name) && !/redocly|lint-ignore/.test(name))
            .sort()
            .map((name) => join(E2E, dir, name))
            .filter((file) => API.test(readFileSync(file, "utf8").slice(0, 4000))),
        )
    : []

export interface Problem {
  readonly rule: string
  readonly severity: "error" | "warn"
  readonly file: string
  readonly pointer: string
  readonly message: string
}

const escape = (segment: string | number): string => String(segment).replaceAll("~", "~0").replaceAll("/", "~1")

const decode = (segment: string): string => {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/** A `#/…` pointer with every segment decoded and escaped once (Redocly writes some percent-encoded). */
export const normalPointer = (pointer: string): string =>
  `#/${pointer
    .replace(/^#\/?/, "")
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) => escape(decode(segment).replaceAll("~1", "/").replaceAll("~0", "~")))
    .join("/")}`

export const keyOf = (problem: Problem): string =>
  [problem.rule, problem.severity, problem.file, problem.pointer, problem.message].join("\u0000")

/** The JSON values of Redocly's `json` output (one per API, written back to back). */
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
    else if (ch === "{" && depth++ === 0) start = i
    else if (ch === "}" && --depth === 0) values.push(JSON.parse(text.slice(start, i + 1)))
  }
  return values
}

interface RedoclyJson {
  readonly problems?: readonly {
    readonly ruleId: string
    readonly severity: "error" | "warn"
    readonly message: string
    readonly location: readonly { readonly source: { readonly ref: string }; readonly pointer?: string }[]
  }[]
}

/** A `redocly.yaml` that extends one preset, in a directory of its own. */
export const presetConfig = (preset: Preset): string => {
  const dir = mkdtempSync(join(tmpdir(), `fast-lint-redocly-${preset}-`))
  const config = join(dir, "redocly.yaml")
  writeFileSync(config, `extends:\n  - ${preset}\n`)
  return config
}

/** Redocly's problems for the files, one `redocly lint` per file (a file Redocly fails on does not stop the others). */
export const redoclyProblems = (config: string, files: readonly string[]): Problem[] => {
  const cwd = resolve(config, "..")
  return files.flatMap((file) => {
    const run = spawnSync(
      REDOCLY,
      ["lint", "--format", "json", "--max-problems", "10000000", "--config", config, file],
      {
        cwd,
        env: { ...process.env, REDOCLY_TELEMETRY: "off", REDOCLY_SUPPRESS_UPDATE_NOTICE: "true", NO_COLOR: "1" },
        encoding: "utf8",
        maxBuffer: 1 << 30,
      },
    )
    return (jsonValues(run.stdout) as RedoclyJson[]).flatMap((json) =>
      (json.problems ?? []).flatMap((problem) => {
        const location = problem.location[0]
        return location === undefined
          ? []
          : [
              {
                rule: problem.ruleId,
                severity: problem.severity,
                file: resolve(cwd, location.source.ref),
                pointer: normalPointer(location.pointer ?? "#/"),
                message: problem.message,
              },
            ]
      }),
    )
  })
}

/** fast-lint's problems for the files, through one linter with the configuration. */
export const fastLintProblems = async (config: string, files: readonly string[]): Promise<Problem[]> => {
  const linter = createLinter({ ruleset: config })
  const problems: Problem[] = []
  for (const file of files)
    for (const result of await linter.lint(file))
      problems.push({
        rule: result.code,
        severity: result.severity === 0 ? "error" : "warn",
        file: result.source ?? file,
        pointer: `#/${result.path.map(escape).join("/")}`,
        message: result.message,
      })
  return problems
}

export interface Comparison {
  readonly expected: number
  readonly actual: number
  readonly missing: readonly Problem[]
  readonly extra: readonly Problem[]
}

/** Distinct problems on both sides; what only Redocly reports (missing) and what only fast-lint reports (extra). */
export const compare = (expected: readonly Problem[], actual: readonly Problem[]): Comparison => {
  const want = new Map(expected.map((problem) => [keyOf(problem), problem]))
  const got = new Map(actual.map((problem) => [keyOf(problem), problem]))
  return {
    expected: want.size,
    actual: got.size,
    missing: [...want.values()].filter((problem) => !got.has(keyOf(problem))),
    extra: [...got.values()].filter((problem) => !want.has(keyOf(problem))),
  }
}
