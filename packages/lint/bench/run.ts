// Cross-tool benchmark (README.md, rendered by report.ts): fast-lint's built command against Spectral, the speclint prototype, vacuum,
// Redocly, buf and protolint. Every measured run is one process (or one process per input for loops) under
// `/usr/bin/time -l`: wall time (measured here around the process), CPU = user + system, and the maximum resident
// set size. Each case runs once unmeasured (file cache, fast-lint's warm cache), then RUNS times; the cases of a
// scenario alternate within each round. Results: `results/<scenario>.json` (with the environment of the run), rendered
// into `README.md` by `report.ts`.
//
//   node bench/run.ts <scenario|all> [runs=5]
//   scenarios: startup, per-file, corpus, stripe-split, proto, presets, vacuum (BENCH_NO_WARMUP=1: no warm-up run)
//
// Paths (override with environment variables): FAST_LINT_BENCH_TOOLS (a project with Spectral, vacuum, Redocly and buf
// installed; default this project, whose devDependencies pin them), FAST_LINT_BENCH_CORPUS (the googleapis checkouts),
// SPECLINT_POC, FAST_LINTER_TEST_CORPUS, PROTOLINT.

import { spawnSync } from "node:child_process"
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, readdirSync } from "node:fs"
import { loadavg, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { RESULTS_DIR, writeResults } from "./results.ts"

const ROOT = resolve(import.meta.dirname, "..")
const PARENT = resolve(ROOT, "../../..")
const TOOLS = process.env["FAST_LINT_BENCH_TOOLS"] ?? import.meta.dirname
const BIN = join(TOOLS, "node_modules/.bin")
const POC = process.env["SPECLINT_POC"] ?? join(PARENT, "speclint-poc")
const TEST_CORPUS = process.env["FAST_LINTER_TEST_CORPUS"] ?? join(PARENT, "fast-linter-test-corpus")
const PROTOLINT = process.env["PROTOLINT"] ?? "/opt/homebrew/bin/protolint"
const CORPUS = join(POC, "corpus/cache")
const GOOGLEAPIS_CORPUS = process.env["FAST_LINT_BENCH_CORPUS"] ?? join(PARENT, "fast-lint-bench/corpus")
const GOOGLEAPIS = join(GOOGLEAPIS_CORPUS, "googleapis")
const GOOGLEAPIS_NO_COMPUTE = join(GOOGLEAPIS_CORPUS, "googleapis-nocompute")
const BUF_LINT_TESTDATA = join(TEST_CORPUS, "buf/private/bufpkg/bufcheck/testdata/lint")
const CLI = join(ROOT, "../cli/dist/aspec.mjs")
const CONFIG = join(ROOT, "bench/config")
const WORK = mkdtempSync(join(tmpdir(), "fast-lint-bench-"))
const CACHE = join(WORK, "cache")

const ENV: NodeJS.ProcessEnv = {
  ...process.env,
  REDOCLY_TELEMETRY: "off",
  REDOCLY_SUPPRESS_UPDATE_NOTICE: "true",
  NO_COLOR: "1",
  FORCE_COLOR: "0",
}

/** One process: the command, its directory, and where its output (a report) goes. */
interface Step {
  readonly cmd: readonly string[]
  readonly cwd: string
  /** The report file: the process's stdout, unless the command writes it itself (`writes`). */
  readonly report: string
  readonly writes?: boolean
}

interface Case {
  readonly id: string
  readonly tool: string
  readonly ruleset: string
  readonly input: string
  readonly steps: readonly Step[]
  readonly count: (report: string) => number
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
// (747 files) takes Spectral many minutes (its resolver), so it is a scenario of its own.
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

const headOf = (file: string): string => readFileSync(file, "utf8").slice(0, 4000)
const isAsyncApi = (file: string): boolean => /^\s*["']?asyncapi["']?\s*:/m.test(headOf(file))
const isAsyncApi2 = (file: string): boolean => /^\s*["']?asyncapi["']?\s*:\s*["']?2\./m.test(headOf(file))

// Counting results in each tool's JSON report.
const jsonArray = (report: string): number => {
  const text = readFileSync(report, "utf8")
  const start = text.indexOf("[")
  if (start < 0) return Number.NaN
  const value: unknown = JSON.parse(text.slice(start))
  return Array.isArray(value) ? value.length : Number.NaN
}
/** The top-level JSON values of a text holding several in a row (Redocly writes one report object per API). */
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
const redoclyCount = (report: string): number =>
  jsonValues(readFileSync(report, "utf8")).reduce<number>(
    (sum, value) => sum + ((value as { problems?: unknown[] }).problems?.length ?? Number.NaN),
    0,
  )
const speclintCount = (report: string): number => {
  const last = readFileSync(report, "utf8").trim().split("\n").pop() ?? ""
  return (JSON.parse(last) as { results: number }).results
}
const jsonLines = (report: string): number =>
  readFileSync(report, "utf8")
    .split("\n")
    .filter((line) => line.startsWith("{")).length
const protolintCount = (report: string): number => {
  const value = JSON.parse(readFileSync(report, "utf8")) as { lints: unknown[] | null }
  return value.lints?.length ?? 0
}

let reportIndex = 0
const report = (): string => join(WORK, `report-${reportIndex++}.out`)

// Commands per tool.
const fastLint = (files: readonly string[], ruleset: string, extra: readonly string[], cwd = ROOT): Step => ({
  cmd: ["node", CLI, "lint", ...(ruleset === "" ? [] : ["-r", ruleset]), "-f", "json", "-q", ...extra, ...files],
  cwd,
  report: report(),
})
const NO_CACHE = ["--no-cache"]
const warm = (workers: string): string[] => ["--cache-dir", join(CACHE, workers), "--workers", workers]
const spectral = (files: readonly string[], ruleset: string): Step => ({
  cmd: [join(BIN, "spectral"), "lint", "-r", ruleset, "-f", "json", "-q", ...files],
  cwd: WORK,
  report: report(),
})
const speclint = (file: string): Step => ({
  cmd: ["node", "--max-old-space-size=8192", join(POC, "poc/p8-one.ts"), "fv", file],
  cwd: POC,
  report: report(),
})
const vacuum = (files: readonly string[], ruleset: string | undefined): Step => {
  const out = report()
  return {
    cmd: [
      join(BIN, "vacuum"),
      "lint",
      ...(ruleset === undefined ? [] : ["-r", ruleset]),
      "--format",
      "json",
      "-o",
      out,
      "-b",
      "-q",
      "--no-update-check",
      ...files,
    ],
    cwd: WORK,
    report: out,
    writes: true,
  }
}
const redocly = (files: readonly string[], config = join(CONFIG, "redocly.yaml")): Step => ({
  cmd: [join(BIN, "redocly"), "lint", "--config", config, "--format", "json", "--max-problems", "10000000", ...files],
  cwd: WORK,
  report: report(),
})
const buf = (cwd: string): Step => ({
  cmd: [join(BIN, "buf"), "lint", "--error-format", "json"],
  cwd,
  report: report(),
})
const protolint = (cwd: string, targets: readonly string[]): Step => {
  const out = report()
  return {
    cmd: [PROTOLINT, "lint", "-reporter", "json", "-output_file", out, ...targets],
    cwd,
    report: out,
    writes: true,
  }
}

const ALL = join(CONFIG, "spectral-all.yaml")
const OAS_ALL = join(CONFIG, "spectral-oas-all.yaml")
const RECOMMENDED = join(CONFIG, "spectral-recommended.yaml")
const VACUUM_SAME = join(CONFIG, "vacuum-spectral-oas.yaml")

type Count = (report: string) => number

const one =
  (id: string, tool: string, ruleset: string, input: string) =>
  (step: Step, count: Count): Case => ({ id, tool, ruleset, input, steps: [step], count })
const loop =
  (id: string, tool: string, ruleset: string, input: string) =>
  (steps: Step[], count: Count): Case => ({ id, tool, ruleset, input, steps, count })

// Scenarios.
const startup = (): Case[] => {
  const doc = join(CONFIG, "trivial.yaml")
  const proto = join(CONFIG, "trivial-proto")
  return [
    one(
      "fast-lint --no-cache",
      "fast-lint",
      "spectral:oas all",
      "trivial.yaml",
    )(fastLint([doc], ALL, NO_CACHE), jsonArray),
    one(
      "fast-lint no configuration --no-cache",
      "fast-lint",
      "aspec:recommended (default)",
      "trivial.yaml",
    )(fastLint([doc], "", NO_CACHE, WORK), jsonArray),
    one(
      "fast-lint aspec:all --no-cache",
      "fast-lint",
      "aspec:all",
      "trivial.yaml",
    )(fastLint([doc], "aspec:all", NO_CACHE), jsonArray),
    one(
      "fast-lint warm caches",
      "fast-lint",
      "spectral:oas all",
      "trivial.yaml",
    )(fastLint([doc], ALL, warm("1")), jsonArray),
    one("spectral", "Spectral", "spectral:oas all", "trivial.yaml")(spectral([doc], ALL), jsonArray),
    one("speclint-poc", "speclint-poc", "spectral:oas all", "trivial.yaml")(speclint(doc), speclintCount),
    one("vacuum same rules", "vacuum", "Spectral rule names", "trivial.yaml")(vacuum([doc], VACUUM_SAME), jsonArray),
    one("vacuum recommended", "vacuum", "vacuum recommended", "trivial.yaml")(vacuum([doc], undefined), jsonArray),
    one("redocly recommended", "Redocly", "Redocly recommended", "trivial.yaml")(redocly([doc]), redoclyCount),
    one(
      "fast-lint proto --no-cache",
      "fast-lint",
      "buf.yaml STANDARD",
      "trivial proto module",
    )(fastLint(["buf.yaml"], "", NO_CACHE, proto), jsonArray),
    one("buf", "buf", "buf.yaml STANDARD", "trivial proto module")(buf(proto), jsonLines),
    one("protolint", "protolint", "protolint default", "trivial proto module")(protolint(proto, ["."]), protolintCount),
  ]
}

const PER_FILE = [
  "aas-v2.6.0-streetlights-mqtt.yml",
  "oas-box_com.json",
  "oas-stripe_com.yaml",
  "oas-github_com_api_github_com.json",
]

const perFile = (): Case[] =>
  PER_FILE.flatMap((name) => {
    const file = join(CORPUS, name)
    const cases = [
      one(`${name} fast-lint`, "fast-lint", "same", name)(fastLint([file], ALL, NO_CACHE), jsonArray),
      one(`${name} spectral`, "Spectral", "same", name)(spectral([file], ALL), jsonArray),
      one(`${name} speclint-poc`, "speclint-poc", "same", name)(speclint(file), speclintCount),
      one(
        `${name} fast-lint recommended`,
        "fast-lint",
        "recommended",
        name,
      )(fastLint([file], RECOMMENDED, NO_CACHE), jsonArray),
      one(`${name} spectral recommended`, "Spectral", "recommended", name)(spectral([file], RECOMMENDED), jsonArray),
      one(`${name} redocly`, "Redocly", "recommended", name)(redocly([file]), redoclyCount),
    ]
    if (!isAsyncApi2(file))
      cases.push(
        one(`${name} vacuum same rules`, "vacuum", "same", name)(vacuum([file], VACUUM_SAME), jsonArray),
        one(`${name} vacuum`, "vacuum", "recommended", name)(vacuum([file], undefined), jsonArray),
      )
    return cases
  })

const corpus = (): Case[] => {
  const files = corpusFiles()
  const openapi = files.filter((file) => !isAsyncApi(file))
  const vacuumFiles = files.filter((file) => !isAsyncApi2(file))
  const n = `corpus (${files.length})`
  const o = `OpenAPI subset (${openapi.length})`
  const v = `corpus without AsyncAPI 2.x (${vacuumFiles.length})`
  return [
    one(
      "fast-lint w1 --no-cache",
      "fast-lint",
      "same",
      n,
    )(fastLint(files, ALL, [...NO_CACHE, "--workers", "1"]), jsonArray),
    one(
      "fast-lint auto --no-cache",
      "fast-lint",
      "same",
      n,
    )(fastLint(files, ALL, [...NO_CACHE, "--workers", "auto"]), jsonArray),
    one("fast-lint w1 warm", "fast-lint", "same", n)(fastLint(files, ALL, warm("1")), jsonArray),
    one("fast-lint auto warm", "fast-lint", "same", n)(fastLint(files, ALL, warm("auto")), jsonArray),
    one("spectral", "Spectral", "same", n)(spectral(files, ALL), jsonArray),
    loop("speclint-poc", "speclint-poc", "same", `${n}, one process per document`)(files.map(speclint), speclintCount),
    one(
      "fast-lint OpenAPI w1 --no-cache",
      "fast-lint",
      "same",
      o,
    )(fastLint(openapi, OAS_ALL, [...NO_CACHE, "--workers", "1"]), jsonArray),
    one("spectral OpenAPI", "Spectral", "same", o)(spectral(openapi, OAS_ALL), jsonArray),
    one("vacuum same rules OpenAPI", "vacuum", "same", o)(vacuum(openapi, VACUUM_SAME), jsonArray),
    one(
      "fast-lint recommended w1 --no-cache",
      "fast-lint",
      "recommended",
      n,
    )(fastLint(files, RECOMMENDED, [...NO_CACHE, "--workers", "1"]), jsonArray),
    one(
      "fast-lint recommended auto --no-cache",
      "fast-lint",
      "recommended",
      n,
    )(fastLint(files, RECOMMENDED, [...NO_CACHE, "--workers", "auto"]), jsonArray),
    one("spectral recommended", "Spectral", "recommended", n)(spectral(files, RECOMMENDED), jsonArray),
    one("vacuum recommended", "vacuum", "recommended", v)(vacuum(vacuumFiles, undefined), jsonArray),
    one("redocly recommended", "Redocly", "recommended", n)(redocly(files), redoclyCount),
  ]
}

const SKIPPED_BUF_MODULES = new Set(["custom_plugins", "custom_wasm_plugins", "policy_local"])

const proto = (): Case[] => {
  const modules = readdirSync(BUF_LINT_TESTDATA)
    .filter((name) => !SKIPPED_BUF_MODULES.has(name))
    .sort()
    .map((name) => join(BUF_LINT_TESTDATA, name))
  const m = `buf lint testdata (${modules.length} modules), one process per module`
  const g = "googleapis (7,466 files)"
  const gn = "googleapis without compute.proto v1, v1beta (7,464 files)"
  const roots = ["google", "grafeas", "backstory"]
  return [
    loop(
      "fast-lint modules",
      "fast-lint",
      "each module's buf.yaml",
      m,
    )(
      modules.map((dir) => fastLint(["**/*.proto"], "", NO_CACHE, dir)),
      jsonArray,
    ),
    one(
      "fast-lint modules one process",
      "fast-lint",
      "each module's buf.yaml",
      `buf lint testdata (${modules.length} modules), one process`,
    )(
      fastLint(
        modules.map((dir) => `${dir}/**/*.proto`),
        "",
        NO_CACHE,
      ),
      jsonArray,
    ),
    loop("buf modules", "buf", "each module's buf.yaml", m)(modules.map(buf), jsonLines),
    loop(
      "protolint modules",
      "protolint",
      "protolint default",
      m,
    )(
      modules.map((dir) => protolint(dir, ["."])),
      protolintCount,
    ),
    one(
      "fast-lint googleapis",
      "fast-lint",
      "buf.yaml STANDARD",
      g,
    )(fastLint(["buf.yaml"], "", NO_CACHE, GOOGLEAPIS), jsonArray),
    one("buf googleapis", "buf", "buf.yaml STANDARD", g)(buf(GOOGLEAPIS), jsonLines),
    one(
      "fast-lint googleapis-nocompute",
      "fast-lint",
      "buf.yaml STANDARD",
      gn,
    )(fastLint(["buf.yaml"], "", NO_CACHE, GOOGLEAPIS_NO_COMPUTE), jsonArray),
    one("buf googleapis-nocompute", "buf", "buf.yaml STANDARD", gn)(buf(GOOGLEAPIS_NO_COMPUTE), jsonLines),
    one(
      "protolint googleapis-nocompute",
      "protolint",
      "protolint default",
      gn,
    )(protolint(GOOGLEAPIS_NO_COMPUTE, roots), protolintCount),
  ]
}

const stripeSplit = (): Case[] => {
  const s = "Stripe split (747 files)"
  return [
    one("fast-lint", "fast-lint", "same", s)(fastLint([STRIPE_SPLIT], ALL, NO_CACHE), jsonArray),
    one("spectral", "Spectral", "same", s)(spectral([STRIPE_SPLIT], ALL), jsonArray),
    one("speclint-poc", "speclint-poc", "same", s)(speclint(STRIPE_SPLIT), speclintCount),
    one("vacuum same rules", "vacuum", "same", s)(vacuum([STRIPE_SPLIT], VACUUM_SAME), jsonArray),
    one("vacuum recommended", "vacuum", "recommended", s)(vacuum([STRIPE_SPLIT], undefined), jsonArray),
    one("redocly recommended", "Redocly", "recommended", s)(redocly([STRIPE_SPLIT]), redoclyCount),
  ]
}

// Presets (roadmap stage P): fast-lint's native presets, Spectral's rulesets, Redocly's `recommended` and `all` through a
// `redocly.yaml`, vacuum's OWASP set; Spectral and Redocly CLI with the same rules where they have them.
const REDOCLY_ALL = join(CONFIG, "redocly-all/redocly.yaml")
const VACUUM_OWASP = join(CONFIG, "vacuum-owasp.yaml")
const PRESET_FILES = ["oas-gov_bc_ca_open511.yaml", "oas-github_com_api_github_com.json"]

/** The fast-lint cases of every preset for some inputs, with extra options. */
const fastLintPresets = (files: readonly string[], input: string, extra: readonly string[], tag: string): Case[] =>
  (
    [
      ["aspec:recommended", "aspec:recommended"],
      ["aspec:all", "aspec:all"],
      ["spectral:oas all", ALL],
      ["Redocly recommended", join(CONFIG, "redocly.yaml")],
      ["Redocly all", REDOCLY_ALL],
      ["vacuum OWASP", VACUUM_OWASP],
    ] as const
  ).map(([ruleset, value]) =>
    one(
      `${input} fast-lint ${ruleset}${tag}`,
      "fast-lint",
      ruleset,
      input,
    )(fastLint(files, value, [...NO_CACHE, ...extra]), jsonArray),
  )

/** Spectral and Redocly CLI with the same rules. */
const vendorPresets = (files: readonly string[], input: string): Case[] => [
  one(`${input} spectral`, "Spectral", "spectral:oas all", input)(spectral(files, ALL), jsonArray),
  one(`${input} redocly recommended`, "Redocly", "Redocly recommended", input)(redocly(files), redoclyCount),
  one(`${input} redocly all`, "Redocly", "Redocly all", input)(redocly(files, REDOCLY_ALL), redoclyCount),
]

const presets = (): Case[] => {
  const files = corpusFiles()
  const n = `corpus (${files.length})`
  return [
    ...PRESET_FILES.flatMap((name) => {
      const file = join(CORPUS, name)
      return [...fastLintPresets([file], name, [], ""), ...vendorPresets([file], name)]
    }),
    ...fastLintPresets(files, n, ["--workers", "1"], " w1"),
    ...fastLintPresets(files, n, ["--workers", "auto"], " auto"),
    ...vendorPresets(files, n),
  ]
}

// vacuum like-for-like: the same vacuum ruleset (`config/vacuum-owasp.yaml`: every rule of `vacuum:owasp`) run by
// aspec lint and by vacuum (this project's pin) on the same OpenAPI documents (vacuum refuses AsyncAPI 2.x, and the OWASP rules are
// OpenAPI rules): a small document, GitHub, and the OpenAPI documents of the corpus in one invocation each.
const vacuumScenario = (): Case[] => {
  const openapi = corpusFiles().filter((file) => !isAsyncApi(file))
  const o = `OpenAPI corpus (${openapi.length})`
  return [
    ...PRESET_FILES.flatMap((name) => {
      const file = join(CORPUS, name)
      return [
        one(
          `${name} fast-lint vacuum OWASP`,
          "fast-lint",
          "vacuum OWASP",
          name,
        )(fastLint([file], VACUUM_OWASP, NO_CACHE), jsonArray),
        one(`${name} vacuum OWASP`, "vacuum", "vacuum OWASP", name)(vacuum([file], VACUUM_OWASP), jsonArray),
      ]
    }),
    one(
      `${o} fast-lint vacuum OWASP w1`,
      "fast-lint",
      "vacuum OWASP",
      o,
    )(fastLint(openapi, VACUUM_OWASP, [...NO_CACHE, "--workers", "1"]), jsonArray),
    one(
      `${o} fast-lint vacuum OWASP auto`,
      "fast-lint",
      "vacuum OWASP",
      o,
    )(fastLint(openapi, VACUUM_OWASP, [...NO_CACHE, "--workers", "auto"]), jsonArray),
    one(`${o} vacuum OWASP`, "vacuum", "vacuum OWASP", o)(vacuum(openapi, VACUUM_OWASP), jsonArray),
  ]
}

const SCENARIOS: Readonly<Record<string, () => Case[]>> = {
  presets,
  vacuum: vacuumScenario,
  startup,
  "per-file": perFile,
  corpus,
  "stripe-split": stripeSplit,
  proto,
}

// Measuring.
const TIME = /^\s*([\d.]+) real\s+([\d.]+) user\s+([\d.]+) sys$/m
const RSS = /^\s*(\d+)\s+maximum resident set size$/m

const runStep = (step: Step): { wall: number; cpu: number; rss: number; exit: number; failure: string | undefined } => {
  const fd = openSync(step.writes === true ? join(WORK, "stdout.out") : step.report, "w")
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
  // Exit 0 or 1 (problems found) for every tool, 100 for buf; anything else is an error of the tool.
  const ok = (step.cmd[0] ?? "").endsWith("/buf") ? exit === 0 || exit === 100 : exit === 0 || exit === 1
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
      const n = existsSync(step.report) ? c.count(step.report) : Number.NaN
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
