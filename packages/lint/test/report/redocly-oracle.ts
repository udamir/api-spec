// Redocly CLI 2.87.0 as the oracle of the Redocly dialect: runs `redocly lint` (REDOCLY_TELEMETRY=off, NODE_ENV=test
// so the timings read `<test>ms`), and turns the problems of its `json` output back into fast-lint results.

import { spawnSync } from "node:child_process"
import { existsSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"

import type { JsonPath, LintResult, Range } from "../../src/core/index.ts"

export const REDOCLY =
  process.env["REDOCLY_BIN"] ?? resolve(import.meta.dirname, "../../../../../fast-lint-bench/node_modules/.bin/redocly")
export const hasRedocly = existsSync(REDOCLY)

export const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
export const E2E =
  process.env["REDOCLY_E2E"] ??
  "/Users/damiryusipov/devProjects/jsProjects/github/fast-linter-test-corpus/redocly-cli/tests/e2e/lint"
export const FULL = process.env["FAST_LINT_FULL"] === "1"

export interface Run {
  readonly stdout: string
  readonly stderr: string
  readonly status: number | null
}

/** `redocly lint <args>` in `dir`; colours only with `color`. */
export const redocly = (dir: string, args: readonly string[], color = false): Run => {
  const env: Record<string, string | undefined> = {
    ...process.env,
    REDOCLY_TELEMETRY: "off",
    REDOCLY_SUPPRESS_UPDATE_NOTICE: "true",
    NODE_ENV: "test",
  }
  delete env["NO_COLOR"]
  delete env["FORCE_COLOR"]
  if (color) env["FORCE_COLOR"] = "1"
  else env["NO_COLOR"] = "1"
  const run = spawnSync(REDOCLY, ["lint", ...args], { cwd: dir, env, encoding: "utf8", maxBuffer: 1 << 28 })
  return { stdout: run.stdout, stderr: run.stderr, status: run.status }
}

interface CliLoc {
  readonly line: number
  readonly col: number
}

interface CliPlace {
  readonly source: { readonly ref: string }
  readonly pointer?: string
  readonly reportOnKey?: boolean
  readonly start?: CliLoc
  readonly end?: CliLoc
}

export interface CliProblem {
  readonly ruleId: string
  readonly severity: "error" | "warn"
  readonly message: string
  readonly location: readonly CliPlace[]
  readonly from?: CliPlace
  readonly reference?: string
  readonly suggest: readonly string[]
}

/** The JSON values of Redocly's `json` output (one object per API, written back to back). */
export interface CliOutput {
  readonly totals: { readonly errors: number; readonly warnings: number; readonly ignored: number }
  readonly problems: CliProblem[]
}

export const jsonValues = (text: string): CliOutput[] => {
  const values: CliOutput[] = []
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
    else if (ch === "}" && --depth === 0) values.push(JSON.parse(text.slice(start, i + 1)) as CliOutput)
  }
  return values
}

const unescape = (segment: string): string => segment.replaceAll("~1", "/").replaceAll("~0", "~")

/** A `#/…` pointer as a path (segments as strings: Redocly's pointers do not tell indexes apart). */
export const pathOf = (pointer: string | undefined): JsonPath =>
  (pointer ?? "#/")
    .slice(2)
    .split("/")
    .filter((segment) => segment !== "")
    .map(unescape)

const rangeOf = (place: CliPlace): Range => ({
  start: { line: (place.start?.line ?? 1) - 1, character: (place.start?.col ?? 1) - 1 },
  end: { line: (place.end?.line ?? 1) - 1, character: (place.end?.col ?? 1) - 1 },
})

/** `referenced from <file>:<line>:<col>` of each `codeframe` block, by block. */
export const fromPositions = (codeframe: string): (CliLoc | undefined)[] =>
  codeframe
    .split(/^\[\d+\] /m)
    .slice(1)
    .map((block) => {
      const match = /\nreferenced from \S+:(\d+):(\d+) /.exec(block)
      return match === null ? undefined : { line: Number(match[1]), col: Number(match[2]) }
    })

/** A Redocly problem as the fast-lint result the dialect formats back into it. */
export const resultOf = (problem: CliProblem, dir: string, from: CliLoc | undefined): LintResult => {
  const [location] = problem.location
  const source = resolve(dir, location?.source.ref ?? "")
  const fromPlace = problem.from
  return {
    code: problem.ruleId,
    message: problem.message,
    path: pathOf(location?.pointer),
    severity: problem.severity === "error" ? 0 : 1,
    source,
    range: location === undefined ? rangeOf({ source: { ref: "" } }) : rangeOf(location),
    ...(location?.reportOnKey === true ? { onKey: true } : {}),
    ...(problem.reference === undefined ? {} : { documentationUrl: problem.reference }),
    ...(problem.suggest.length === 0 ? {} : { suggest: problem.suggest }),
    ...(fromPlace === undefined
      ? {}
      : {
          from: {
            source: resolve(dir, fromPlace.source.ref),
            path: pathOf(fromPlace.pointer),
            range: rangeOf({ ...fromPlace, start: from ?? { line: 1, col: 1 }, end: { line: 1, col: 3 } }),
          },
        }),
  }
}

/** Redocly's e2e lint fixtures with an `openapi.yaml` (the directories `redocly lint openapi.yaml` runs in). */
export const e2eDirectories = (): string[] =>
  existsSync(E2E)
    ? readdirSync(E2E)
        .filter((name) => existsSync(join(E2E, name, "openapi.yaml")))
        .sort()
        .map((name) => join(E2E, name))
    : []
