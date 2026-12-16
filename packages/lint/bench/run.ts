// Command benchmark (README.md, rendered by report.ts): the built `aspec lint` command on its native presets and on
// protobuf modules with their own `buf.yaml`. Every measured run is one process (or one process per input for loops)
// under `/usr/bin/time -l`: wall time (measured here around the process), CPU = user + system, and the maximum resident
// set size. Each case runs once unmeasured (file cache, warm caches), then RUNS times; the cases of a scenario
// alternate within each round. Results: `results/<scenario>.json` (with the environment of the run), rendered into
// `README.md` by `report.ts`.
//
//   node bench/run.ts <scenario|all> [runs=5]
//   scenarios: startup, corpus, stripe-split, proto, presets (BENCH_NO_WARMUP=1: no warm-up run)
//
// Paths (override with environment variables): ASPEC_LINT_CORPUS (the OpenAPI and AsyncAPI corpus),
// ASPEC_LINT_BENCH_CORPUS (the googleapis checkouts), ASPEC_LINT_TEST_CORPUS (the protobuf test modules).

import { spawnSync } from "node:child_process"
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, readdirSync } from "node:fs"
import { loadavg, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { RESULTS_DIR, writeResults } from "./lib/results.ts"
import { GOOGLEAPIS_CORPUS, TEST_CORPUS } from "../test/support/siblings.ts"

const ROOT = resolve(import.meta.dirname, "..")
const CORPUS = process.env["ASPEC_LINT_CORPUS"] ?? resolve(ROOT, "../../../speclint-poc/corpus/cache")
const GOOGLEAPIS = join(GOOGLEAPIS_CORPUS, "googleapis")
const GOOGLEAPIS_NO_COMPUTE = join(GOOGLEAPIS_CORPUS, "googleapis-nocompute")
const BUF_LINT_TESTDATA = join(TEST_CORPUS, "buf/private/bufpkg/bufcheck/testdata/lint")
const CLI = join(ROOT, "../cli/dist/aspec.mjs")
const CONFIG = join(ROOT, "bench/lib/config")
const WORK = mkdtempSync(join(tmpdir(), "aspec-lint-bench-"))
const CACHE = join(WORK, "cache")

const ENV: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" }

/** One process: the command, its directory, and where its output (a JSON report) goes. */
interface Step {
  readonly cmd: readonly string[]
  readonly cwd: string
  readonly report: string
}

interface Case {
  readonly id: string
  readonly tool: string
  readonly ruleset: string
  readonly input: string
  readonly steps: readonly Step[]
}

interface Sample {
  readonly wall: number
  readonly cpu: number
  readonly rss: number
  readonly exits: readonly number[]
  readonly results: number | null
  readonly failures: readonly string[]
}

// Corpus documents: the 79 files and the Box and Twilio multi-file splits (entry files), 81 units. The Stripe split
// (747 files) is a scenario of its own.
const STRIPE_SPLIT = join(CORPUS, "multi/oas-stripe_com/openapi.yaml")
const corpusFiles = (): string[] => [
  ...readdirSync(CORPUS)
    .filter((name) => /\.(json|ya?ml)$/.test(name))
    .sort()
    .map((name) => join(CORPUS, name)),
  ...readdirSync(join(CORPUS, "multi"))
    .sort()
    .map((dir) => {
      const entry = readdirSync(join(CORPUS, "multi", dir)).find((name) => name.startsWith("openapi."))
      return join(CORPUS, "multi", dir, entry ?? "openapi.yaml")
    })
    .filter((file) => file !== STRIPE_SPLIT),
]

/** The number of results in a JSON report (an array). */
const resultCount = (report: string): number => {
  const text = readFileSync(report, "utf8")
  const start = text.indexOf("[")
  if (start < 0) return Number.NaN
  const value: unknown = JSON.parse(text.slice(start))
  return Array.isArray(value) ? value.length : Number.NaN
}

let reportIndex = 0
const report = (): string => join(WORK, `report-${reportIndex++}.out`)

const aspecLint = (files: readonly string[], ruleset: string, extra: readonly string[], cwd = ROOT): Step => ({
  cmd: ["node", CLI, "lint", ...(ruleset === "" ? [] : ["-r", ruleset]), "-f", "json", "-q", ...extra, ...files],
  cwd,
  report: report(),
})
const NO_CACHE = ["--no-cache"]
/** Options of a warm run: a cache directory of its own (filled by the warm-up run) and the workers. */
const warm = (workers: string, cache = workers): string[] => ["--cache-dir", join(CACHE, cache), "--workers", workers]

const PRESETS = ["aspec:recommended", "aspec:all"] as const

const one =
  (id: string, ruleset: string, input: string) =>
  (step: Step): Case => ({ id, tool: "aspec lint", ruleset, input, steps: [step] })
const loop =
  (id: string, ruleset: string, input: string) =>
  (steps: Step[]): Case => ({ id, tool: "aspec lint", ruleset, input, steps })

// Scenarios.
const startup = (): Case[] => {
  const doc = join(CONFIG, "trivial.yaml")
  const proto = join(CONFIG, "trivial-proto")
  return [
    one(
      "aspec lint no configuration --no-cache",
      "aspec:recommended (default)",
      "trivial.yaml",
    )(aspecLint([doc], "", NO_CACHE, WORK)),
    one("aspec lint aspec:all --no-cache", "aspec:all", "trivial.yaml")(aspecLint([doc], "aspec:all", NO_CACHE)),
    one(
      "aspec lint aspec:all warm caches",
      "aspec:all",
      "trivial.yaml",
    )(aspecLint([doc], "aspec:all", warm("1", "startup"))),
    one(
      "aspec lint proto --no-cache",
      "buf.yaml STANDARD",
      "trivial proto module",
    )(aspecLint(["buf.yaml"], "", NO_CACHE, proto)),
  ]
}

/** Warm caches on the corpus: the result cache and the compile cache filled by the warm-up run. */
const corpus = (): Case[] => {
  const files = corpusFiles()
  const n = `corpus (${files.length})`
  return PRESETS.flatMap((preset) =>
    ["1", "auto"].map((workers) =>
      one(
        `aspec lint ${preset} ${workers === "1" ? "w1" : workers} warm`,
        preset,
        n,
      )(aspecLint(files, preset, warm(workers, `${preset.replace(":", "-")}-${workers}`))),
    ),
  )
}

const SKIPPED_BUF_MODULES = new Set(["custom_plugins", "custom_wasm_plugins", "policy_local"])

const proto = (): Case[] => {
  const modules = readdirSync(BUF_LINT_TESTDATA)
    .filter((name) => !SKIPPED_BUF_MODULES.has(name))
    .sort()
    .map((name) => join(BUF_LINT_TESTDATA, name))
  const g = "googleapis (7,466 files)"
  const gn = "googleapis without compute.proto v1, v1beta (7,464 files)"
  return [
    loop(
      "aspec lint modules",
      "each module's buf.yaml",
      `buf lint testdata (${modules.length} modules), one process per module`,
    )(modules.map((dir) => aspecLint(["**/*.proto"], "", NO_CACHE, dir))),
    one(
      "aspec lint modules one process",
      "each module's buf.yaml",
      `buf lint testdata (${modules.length} modules), one process`,
    )(
      aspecLint(
        modules.map((dir) => `${dir}/**/*.proto`),
        "",
        NO_CACHE,
      ),
    ),
    one("aspec lint googleapis", "buf.yaml STANDARD", g)(aspecLint(["buf.yaml"], "", NO_CACHE, GOOGLEAPIS)),
    one(
      "aspec lint googleapis-nocompute",
      "buf.yaml STANDARD",
      gn,
    )(aspecLint(["buf.yaml"], "", NO_CACHE, GOOGLEAPIS_NO_COMPUTE)),
  ]
}

const stripeSplit = (): Case[] => {
  const s = "Stripe split (747 files)"
  return PRESETS.map((preset) => one(`aspec lint ${preset}`, preset, s)(aspecLint([STRIPE_SPLIT], preset, NO_CACHE)))
}

// Presets: every native preset, cold, on single documents and on the corpus with one worker and with `auto`.
const PRESET_FILES = ["oas-gov_bc_ca_open511.yaml", "oas-github_com_api_github_com.json"]

/** The cases of every preset for some inputs, with extra options. */
const presetCases = (files: readonly string[], input: string, extra: readonly string[], tag: string): Case[] =>
  PRESETS.map((preset) =>
    one(`${input} aspec lint ${preset}${tag}`, preset, input)(aspecLint(files, preset, [...NO_CACHE, ...extra])),
  )

const presets = (): Case[] => {
  const files = corpusFiles()
  const n = `corpus (${files.length})`
  return [
    ...PRESET_FILES.flatMap((name) => presetCases([join(CORPUS, name)], name, [], "")),
    ...presetCases(files, n, ["--workers", "1"], " w1"),
    ...presetCases(files, n, ["--workers", "auto"], " auto"),
  ]
}

const SCENARIOS: Readonly<Record<string, () => Case[]>> = {
  presets,
  startup,
  corpus,
  "stripe-split": stripeSplit,
  proto,
}

// Measuring.
const TIME = /^\s*([\d.]+) real\s+([\d.]+) user\s+([\d.]+) sys$/m
const RSS = /^\s*(\d+)\s+maximum resident set size$/m

const runStep = (step: Step): { wall: number; cpu: number; rss: number; exit: number; failure: string | undefined } => {
  const fd = openSync(step.report, "w")
  const started = process.hrtime.bigint()
  const result = spawnSync("/usr/bin/time", ["-l", ...step.cmd], {
    cwd: step.cwd,
    env: ENV,
    stdio: ["ignore", fd, "pipe"],
    maxBuffer: 1 << 30,
  })
  const wall = Number(process.hrtime.bigint() - started) / 1e6
  closeSync(fd)
  const stderr = result.stderr.toString("utf8")
  const time = TIME.exec(stderr)
  const rss = RSS.exec(stderr)
  const exit = result.status ?? -1
  const cpu = time === null ? Number.NaN : (Number(time[2]) + Number(time[3])) * 1000
  // Exit 0 or 1 (problems found); anything else is an error.
  const ok = exit === 0 || exit === 1
  const crashed = result.signal !== null || time === null || !ok
  const failure = crashed
    ? `${step.cmd.slice(0, 3).join(" ")} … exit ${exit} ${result.signal ?? ""}: ${stderr.slice(0, 400)}`
    : undefined
  return { wall, cpu, rss: rss === null ? Number.NaN : Number(rss[1]), exit, failure }
}

const runCase = (c: Case): Sample => {
  let wall = 0
  let cpu = 0
  let rss = 0
  let results: number | null = 0
  const exits: number[] = []
  const failures: string[] = []
  for (const step of c.steps) {
    const r = runStep(step)
    wall += r.wall
    cpu += r.cpu
    rss = Math.max(rss, r.rss)
    exits.push(r.exit)
    if (r.failure !== undefined) failures.push(r.failure)
    try {
      const n = existsSync(step.report) ? resultCount(step.report) : Number.NaN
      results = results === null || Number.isNaN(n) ? null : results + n
    } catch {
      results = null
    }
  }
  return { wall, cpu, rss, exits: [...new Set(exits)], results, failures: [...new Set(failures)] }
}

const main = (): void => {
  const which = process.argv[2] ?? "all"
  const runs = Number(process.argv[3] ?? 5)
  const names = which === "all" ? Object.keys(SCENARIOS) : [which]
  for (const name of names) {
    const make = SCENARIOS[name]
    if (make === undefined) throw new Error(`unknown scenario ${name}`)
    // BENCH_ONLY=<regex>: run only the matching cases and replace them in the scenario's existing results.
    const loadAverageAtStart = loadavg().map((value) => Math.round(value * 100) / 100)
    const only = process.env["BENCH_ONLY"]
    const cases = make().filter((c) => only === undefined || new RegExp(only).test(c.id))
    const samples = new Map<string, Sample[]>(cases.map((c) => [c.id, []]))
    const warmup = new Map<string, Sample>()
    for (const c of process.env["BENCH_NO_WARMUP"] === "1" ? [] : cases) {
      process.stderr.write(`[${name}] warm-up ${c.id}\n`)
      warmup.set(c.id, runCase(c))
    }
    for (let round = 0; round < runs; round++) {
      const order = round % 2 === 0 ? cases : cases.toReversed()
      for (const c of order) {
        const sample = runCase(c)
        samples.get(c.id)?.push(sample)
        process.stderr.write(
          `[${name}] ${round + 1}/${runs} ${c.id}: ${(sample.wall / 1000).toFixed(2)} s, ${sample.results ?? "?"} results\n`,
        )
      }
    }
    const date = new Date().toISOString()
    const fresh = cases.map((c) => ({
      date,
      id: c.id,
      tool: c.tool,
      ruleset: c.ruleset,
      input: c.input,
      processes: c.steps.length,
      warmup: warmup.get(c.id),
      samples: samples.get(c.id),
    }))
    const file = join(RESULTS_DIR, `${name}.json`)
    const previous =
      only !== undefined && existsSync(file)
        ? (JSON.parse(readFileSync(file, "utf8")) as { cases: { id: string }[] }).cases
        : []
    const out = previous.length === 0 ? fresh : previous.map((c) => fresh.find((f) => f.id === c.id) ?? c)
    writeResults(name, process.argv.slice(2), { scenario: name, runs, date, loadAverageAtStart, cases: out })
  }
}

main()
