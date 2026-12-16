// Performance budgets (roadmap stage P): a fast check that fails on regressions, for CI (`pnpm check` of this project,
// `pnpm bench:check` of `@api-spec/lint`; the check builds `@api-spec/cli` first, after the builds of `@api-spec/jv` and
// `@api-spec/lint`). Two kinds of cases, each in fresh processes, interleaved,
// median of RUNS:
//
// - startup: `aspec lint` (the built `aspec` command line) on an 11-line OpenAPI document with no configuration (the
//   default `aspec:recommended`) and with `-r aspec:all` (the compile cache warm). The
//   budgets were recorded before the move into aspec (D-132). With BASELINE_CLI (a built `aspec` command line) the
//   same cases also run with it, interleaved in the same rounds, and each `aspec lint` case may
//   exceed the baseline's median by at most STARTUP_ALLOWANCE (5 ms, chapter 16 §16.2.4);
// - lint: per-document time of each native preset on a fixed sample of the corpus (warm, in one process per preset):
//   `aspec:recommended`, `aspec:all`;
// - walk floor (chapter 16 §16.5.7): one corpus round of the tree engine's walk with no rule work (`bench/walk-floor.ts`,
//   from source, median of 10 warm rounds in one process).
//
// Budgets are in `budget.json` (with the environment they were recorded in), recorded on the reference machine with a
// calibration workload (JSON parsing and a fixed allocation-heavy loop, the kind of work linting does) that runs as one
// more case of the interleaved rounds, so it sees the same load as the cases; every budget is scaled by the ratio of
// its median calibration time to the recorded one (on another machine, or on this one under load). A case fails when it exceeds its scaled budget by more than
// TOLERANCE (default 25%). Also machine-independent: the no-configuration startup may exceed `-r aspec:all`'s by at
// most 10%.
//
//   node budget.ts [--update] [--runs 7]
//
// ASPEC_LINT_CORPUS: the corpus directory (the lint cases are skipped, with a note, when it is missing).

import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { environment } from "./lib/results.ts"

const ROOT = join(import.meta.dirname, "..")
const CLI = process.env["ASPEC_CLI"] ?? join(ROOT, "../cli/dist/aspec.mjs")
const ENTRY = join(ROOT, "dist/index.mjs")
const BUDGETS = join(import.meta.dirname, "budget.json")
const CONFIG = join(import.meta.dirname, "lib/config")
const CORPUS = process.env["ASPEC_LINT_CORPUS"] ?? join(ROOT, "../../../speclint-poc/corpus/cache")
const TOLERANCE = Number(process.env["ASPEC_LINT_BUDGET_TOLERANCE"] ?? 0.25)
/** How much slower `aspec lint` may start than the baseline command line (BASELINE_CLI), in ms. */
const STARTUP_ALLOWANCE = 5
const BASELINE_CLI = process.env["BASELINE_CLI"]

/** The fixed sample: small to large, OpenAPI 2.0, 3.0, 3.1, AsyncAPI 2 and 3 (about 4 MB). */
const SAMPLE = [
  "oas-gov_bc_ca_open511.yaml",
  "oas-urlbox_io.json",
  "oas-o2_cz_mobility.json",
  "oas-box_com.json",
  "aas-v2.6.0-streetlights-mqtt.yml",
  "aas-v3.0.0-social_media_backend_asyncapi.yaml",
]

const PRESETS = ["aspec:recommended", "aspec:all"]

const { values } = parseArgs({ options: { update: { type: "boolean" }, runs: { type: "string", default: "7" } } })
const RUNS = Number(values.runs)

const median = (samples: readonly number[]): number => {
  const sorted = [...samples].sort((a, b) => a - b)
  return sorted[sorted.length >> 1] ?? Number.NaN
}

/** Wall time of one process, in ms. */
const timed = (args: readonly string[], cwd: string): number => {
  const start = process.hrtime.bigint()
  const run = spawnSync(process.execPath, args, { cwd, encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } })
  if (run.status !== 0 && run.status !== 1)
    throw new Error(`${args.join(" ")}: exit ${String(run.status)} ${run.stderr}`)
  return Number(process.hrtime.bigint() - start) / 1e6
}

/** Startup cases: the command on the trivial document, from a directory without configuration. */
const startupCases = (): Record<string, () => number> => {
  const dir = mkdtempSync(join(tmpdir(), "aspec-lint-budget-"))
  const doc = join(dir, "trivial.yaml")
  writeFileSync(doc, readFileSync(join(CONFIG, "trivial.yaml")))
  const lint = (cli: string, extra: readonly string[]) => () =>
    timed([cli, "lint", "-q", "-f", "json", ...extra, doc], dir)
  const cases = (cli: string, prefix: string): Record<string, () => number> => ({
    [`${prefix}startup: no configuration`]: lint(cli, []),
    [`${prefix}startup: -r aspec:all`]: lint(cli, ["-r", "aspec:all"]),
  })
  return {
    ...cases(CLI, ""),
    ...(BASELINE_CLI === undefined ? {} : cases(BASELINE_CLI, "baseline ")),
  }
}

/** A preset's warm time per round over the sample, measured in a fresh process (median of three rounds). */
const LINT_SCRIPT = `
const { createLinter } = await import(process.argv[1])
const [ruleset, ...files] = process.argv.slice(2)
const linter = createLinter({ ruleset, discover: false })
const rounds = []
for (let round = 0; round < 4; round++) {
  const start = performance.now()
  for (const file of files) await linter.lint(file)
  if (round > 0) rounds.push(performance.now() - start)
}
rounds.sort((a, b) => a - b)
console.log(rounds[1])
`

const lintCases = (): Record<string, () => number> => {
  const files = SAMPLE.map((name) => join(CORPUS, name))
  if (!files.every((file) => existsSync(file))) {
    console.log(`lint cases skipped: the corpus sample is not in ${CORPUS}`)
    return {}
  }
  return Object.fromEntries(
    PRESETS.map((name) => [
      `lint: ${name}`,
      () => {
        const run = spawnSync(process.execPath, ["--input-type=module", "-e", LINT_SCRIPT, ENTRY, name, ...files], {
          encoding: "utf8",
        })
        if (run.status !== 0) throw new Error(`${name}: ${run.stderr}`)
        return Number(run.stdout.trim())
      },
    ]),
  )
}

/** The tree engine's walk floor: one corpus round with no rule work, in a fresh process (from source). */
const walkCases = (): Record<string, () => number> => {
  if (!existsSync(CORPUS)) return {}
  return {
    "walk floor: tree engine": () => {
      const args = ["--conditions=source", join(import.meta.dirname, "walk-floor.ts"), "tree", "10"]
      // the walk floor's own results go to a scratch directory: the check changes no tracked file
      const run = spawnSync(process.execPath, args, {
        cwd: ROOT,
        encoding: "utf8",
        env: {
          ...process.env,
          BENCH_RESULTS: mkdtempSync(join(tmpdir(), "aspec-lint-walk-")),
          ASPEC_LINT_CORPUS: CORPUS,
        },
      })
      if (run.status !== 0) throw new Error(`walk floor: ${run.stderr}`)
      return Number(run.stdout.trim().split(" ")[1])
    },
  }
}

/**
 * The calibration workload (JSON parsing of the sample and building objects, the kind of work linting does), in ms: a
 * fresh process that prints the median of its five warm rounds. It runs as one more case of the interleaved rounds, so
 * it meets the same machine load as the cases it scales, and the scale is the median over all rounds.
 */
const CALIBRATION_SCRIPT = `
const { readFileSync } = await import("node:fs")
const texts = process.argv.slice(1).map((file) => readFileSync(file, "utf8"))
const samples = []
for (let round = 0; round < 6; round++) {
  const start = performance.now()
  for (let i = 0; i < 5; i++) for (const text of texts) JSON.stringify(JSON.parse(text))
  const objects = []
  for (let i = 0; i < 400_000; i++) objects.push({ i, s: \`k\${i % 1000}\`, a: [i] })
  if (round > 0) samples.push(performance.now() - start)
}
samples.sort((a, b) => a - b)
console.log(samples[samples.length >> 1])
`

const CALIBRATION = "calibration"

const calibrationCase = (): Record<string, () => number> => {
  const files = SAMPLE.filter((name) => name.endsWith(".json"))
    .map((name) => join(CORPUS, name))
    .filter((file) => existsSync(file))
  return {
    [CALIBRATION]: () => {
      const run = spawnSync(process.execPath, ["--input-type=module", "-e", CALIBRATION_SCRIPT, ...files], {
        encoding: "utf8",
      })
      if (run.status !== 0) throw new Error(`calibration: ${run.stderr}`)
      return Number(run.stdout.trim())
    },
  }
}

interface Budgets {
  readonly calibration: number
  readonly cases: Record<string, number>
}

const measure = (cases: Record<string, () => number>): Record<string, number> => {
  const names = Object.keys(cases)
  const samples = new Map<string, number[]>(names.map((name) => [name, []]))
  for (const name of names) cases[name]?.() // warm-up: file cache, compile cache
  for (let round = 0; round < RUNS; round++)
    for (const name of round % 2 === 0 ? names : names.toReversed()) samples.get(name)?.push(cases[name]?.() ?? 0)
  return Object.fromEntries(names.map((name) => [name, median(samples.get(name) ?? [])]))
}

const main = (): number => {
  const { [CALIBRATION]: calibration = Number.NaN, ...measured } = measure({
    ...calibrationCase(),
    ...startupCases(),
    ...lintCases(),
    ...walkCases(),
  })
  if (values.update === true) {
    const rounded = Object.fromEntries(Object.entries(measured).map(([name, ms]) => [name, Math.round(ms)]))
    const recorded = { calibration: Math.round(calibration), cases: rounded, environment: environment() }
    writeFileSync(BUDGETS, `${JSON.stringify(recorded, null, 2)}\n`)
    console.log(`budgets written to ${BUDGETS}`)
  }
  const budgets = JSON.parse(readFileSync(BUDGETS, "utf8")) as Budgets
  const scale = calibration / budgets.calibration
  console.log(
    `calibration ${calibration.toFixed(0)} ms (recorded ${budgets.calibration} ms): budgets × ${scale.toFixed(2)}`,
  )
  let failures = 0
  for (const [name, ms] of Object.entries(measured)) {
    if (name.startsWith("baseline ")) continue
    const budget = (budgets.cases[name] ?? Number.NaN) * scale
    // a case without a budget fails too (NaN): record budgets with --update
    const over = !(ms <= budget * (1 + TOLERANCE))
    if (over) failures++
    console.log(
      `${over ? "FAIL" : "ok  "} ${name.padEnd(32)} ${ms.toFixed(0).padStart(6)} ms  budget ${budget.toFixed(0)} ms`,
    )
  }
  for (const [name, ms] of Object.entries(measured)) {
    const baseline = measured[`baseline ${name}`]
    if (baseline === undefined) continue
    const ok = ms <= baseline + STARTUP_ALLOWANCE
    if (!ok) failures++
    console.log(
      `${ok ? "ok  " : "FAIL"} ${name.padEnd(32)} ${ms.toFixed(1).padStart(6)} ms  baseline ${baseline.toFixed(1)} ms (+${STARTUP_ALLOWANCE} ms allowed)`,
    )
  }
  const noConfig = measured["startup: no configuration"] ?? 0
  const all = measured["startup: -r aspec:all"] ?? Number.NaN
  const relative = noConfig <= all * 1.1
  if (!relative) failures++
  console.log(`${relative ? "ok  " : "FAIL"} no-configuration startup within 10% of -r aspec:all`)
  return failures
}

process.exitCode = main() > 0 ? 1 : 0
