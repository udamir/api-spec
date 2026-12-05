// Redocly CLI 2.87.0 as an oracle (`REDOCLY_TELEMETRY=off`): runs `redocly lint --format json` with a configuration
// and gives its problems in the fixtures' shape (sources relative to the run's directory).

import { spawnSync } from "node:child_process"
import { realpathSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

export const REDOCLY =
  process.env["REDOCLY_BIN"] ?? resolve(import.meta.dirname, "../../../../../fast-lint-bench/node_modules/.bin/redocly")

export interface Problem {
  readonly ruleId: string
  readonly severity: string
  readonly message: string
  readonly pointer: string
  readonly source: string
  readonly reportOnKey: boolean
  readonly start?: { line: number; col: number }
  readonly from?: { readonly pointer: string; readonly source: string }
}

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

interface CliProblem {
  ruleId: string
  severity: string
  message: string
  location: {
    source: { ref: string }
    pointer?: string
    reportOnKey?: boolean
    start?: { line: number; col: number }
  }[]
  from?: { source: { ref: string }; pointer?: string }
}

const relativeTo = (dir: string, ref: string): string => (ref.startsWith(dir) ? ref.slice(dir.length + 1) : ref)

export const toProblem = (problem: CliProblem, dir: string): Problem => {
  const location = problem.location[0]
  return {
    ruleId: problem.ruleId,
    severity: problem.severity,
    message: problem.message,
    pointer: location?.pointer ?? "#/",
    source: relativeTo(dir, location?.source.ref ?? ""),
    reportOnKey: location?.reportOnKey === true,
    ...(location?.start === undefined ? {} : { start: location.start }),
    ...(problem.from === undefined
      ? {}
      : { from: { pointer: problem.from.pointer ?? "#/", source: relativeTo(dir, problem.from.source.ref) } }),
  }
}

/** Lints `files` from `dir` with the configuration (written to `configDir`, by default `dir`). */
/** Lints and also tells whether Redocly failed on a file ("Something went wrong when processing ..."). */
export const runRedoclyChecked = (
  dir: string,
  files: readonly string[],
  config: string,
  configDir = dir,
): { problems: Problem[]; failed: string | undefined } => {
  const configFile = join(configDir, "redocly.yaml")
  writeFileSync(configFile, config)
  const args = ["lint", ...files, "--config", configFile, "--format", "json", "--max-problems", "100000"]
  const run = spawnSync(REDOCLY, args, {
    cwd: dir,
    env: { ...process.env, REDOCLY_TELEMETRY: "off", REDOCLY_SUPPRESS_UPDATE_NOTICE: "true", NO_COLOR: "1" },
    encoding: "utf8",
    maxBuffer: 1 << 28,
  })
  const failed = /Something went wrong when processing [^\n]*:\s*\n\s*- ([^\n]*)/.exec(run.stderr)?.[1]
  const problems = jsonValues(run.stdout).flatMap((value) =>
    ((value as { problems?: CliProblem[] }).problems ?? []).map((problem) => toProblem(problem, dir)),
  )
  return { problems, failed }
}

export const runRedocly = (dir: string, files: readonly string[], config: string, configDir = dir): Problem[] => {
  const configFile = join(configDir, "redocly.yaml")
  writeFileSync(configFile, config)
  const args = ["lint", ...files, "--config", configFile, "--format", "json", "--max-problems", "100000"]
  const run = spawnSync(REDOCLY, args, {
    cwd: dir,
    env: { ...process.env, REDOCLY_TELEMETRY: "off", REDOCLY_SUPPRESS_UPDATE_NOTICE: "true", NO_COLOR: "1" },
    encoding: "utf8",
    maxBuffer: 1 << 28,
  })
  return jsonValues(run.stdout).flatMap((value) =>
    ((value as { problems?: CliProblem[] }).problems ?? []).map((problem) => toProblem(problem, dir)),
  )
}

/** What `redocly lint <args> --format json` gave: problems, exit status, and whether it linted at all. */
export interface CliRun {
  readonly problems: Problem[]
  readonly status: number | null
  /** Redocly stopped before linting (a configuration error, no API) or failed on a file. */
  readonly stopped: boolean
}

/** A problem with the run's directory in its message (a file path Redocly names) written as `{dir}`. */
const withDirectory = (problem: Problem, dir: string): Problem => {
  const real = realpathSync(dir)
  const message = problem.message.replaceAll(real, "{dir}").replaceAll(dir, "{dir}")
  return message === problem.message ? problem : { ...problem, message }
}

/** `redocly lint` with arguments as a test gives them, in `dir`. */
export const runRedoclyArgs = (dir: string, args: readonly string[]): CliRun => {
  const run = spawnSync(REDOCLY, ["lint", ...args, "--format", "json", "--max-problems", "100000"], {
    cwd: dir,
    env: { ...process.env, REDOCLY_TELEMETRY: "off", REDOCLY_SUPPRESS_UPDATE_NOTICE: "true", NO_COLOR: "1" },
    encoding: "utf8",
    maxBuffer: 1 << 28,
  })
  const stopped = !run.stderr.includes("validating ") || run.stderr.includes("Something went wrong")
  const problems = jsonValues(run.stdout).flatMap((value) =>
    ((value as { problems?: CliProblem[] }).problems ?? []).map((problem) =>
      withDirectory(toProblem(problem, dir), dir),
    ),
  )
  return { problems, status: run.status, stopped }
}
