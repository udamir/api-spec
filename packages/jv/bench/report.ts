// Renders `bench/README.md` from `bench/results/*.json` and rewrites the benchmark summary of `packages/jv/README.md`
// between `<!-- bench:summary:start -->` and `<!-- bench:summary:end -->`. The output depends only on the result
// files: the same results give the same bytes.
//
//   node report.ts            (`pnpm report`)
//   node report.ts --check    (`pnpm report:check`) fails when either is not what the results give

import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { BENCH, RESULTS, type Environment } from "./lib/runner.ts"

interface CellResult<S> {
  readonly id: string
  readonly samples: readonly S[]
}

interface Result<S, C> {
  readonly bench: string
  readonly environment: Environment
  readonly versions: Readonly<Record<string, string>>
  readonly config: C
  readonly cells: readonly CellResult<S>[]
}

interface Corpus {
  readonly documents: number
  readonly checks: number
  readonly standaloneChecks: number
}

interface ThroughputSample {
  readonly checks: number
  readonly valid: number
  readonly invalid: number
  readonly issues: number
  readonly first: number
  readonly warm: readonly number[]
}

interface CompileSample {
  readonly schemas: number
  readonly issues: number | null
  readonly ms: number
}

interface StartupSample {
  readonly processMs: number
  readonly importMs: number
}

interface FormatSample {
  readonly validNs: number
  readonly invalidNs: number
  readonly validPassed: number
  readonly invalidPassed: number
}

type Throughput = Result<ThroughputSample, { rounds: number; warmPasses: number; corpus: Corpus }>
type Compile = Result<CompileSample, { rounds: number; corpus: Corpus }>
type Startup = Result<StartupSample, { rounds: number }>
type Formats = Result<FormatSample, { rounds: number; baseline: string; tools: readonly string[]; formats: readonly string[] }>

const read = <T>(name: string): T | undefined => {
  const file = join(RESULTS, `${name}.json`)
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : undefined
}

// ------------------------------------------------------------------------------------------------- formatting

const median = (values: readonly number[]): number => {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? (sorted[middle] ?? Number.NaN) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
}

const grouped = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",")

const ms = (value: number): string => {
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`
  if (value >= 100) return `${Math.round(value)} ms`
  if (value >= 10) return `${value.toFixed(1)} ms`
  return `${value.toFixed(2)} ms`
}

const spread = (values: readonly number[]): string =>
  `${ms(median(values))} (${ms(Math.min(...values))}–${ms(Math.max(...values))})`

const table = (head: readonly string[], rows: readonly (readonly string[])[]): string[] => [
  `| ${head.join(" | ")} |`,
  `|${head.map((_, i) => (i === 0 ? "---" : "---:")).join("|")}|`,
  ...rows.map((row) => `| ${row.join(" | ")} |`),
]

const LABELS: Readonly<Record<string, string>> = {
  "jv-schema": "jv `SchemaValidator`",
  "ajv-schema": "Ajv `validate`",
  "jv-document": "jv `DocumentValidator`",
  "ajv-document": "Ajv `getSchema` on the document",
  none: "Node, nothing imported",
  jv: "`@api-spec/jv`",
  "jv-examples": "`@api-spec/jv/examples`",
  ajv: "Ajv (draft 4 and 2020-12 builds, ajv-formats)",
}

const label = (id: string): string => LABELS[id] ?? id

const environmentLine = (env: Environment): string => {
  const fixed = (values: readonly number[]): string => values.map((v) => v.toFixed(2)).join(" / ")
  const load = `load average ${fixed(env.loadStart)} at the start, ${fixed(env.loadEnd)} at the end`
  const flag = env.load === "high" ? " (**high load**: the numbers are less reliable)" : ""
  return `${env.date}, Node ${env.node}, ${env.platform}, ${env.cpu} (${env.cores} cores, ${env.memoryGiB} GiB), ${load}${flag}.`
}

/** Per process the median of its warm passes; the cell's warm figure is the median of those. */
const warmOf = (sample: ThroughputSample): number => median(sample.warm)

const cell = <S>(result: Result<S, unknown> | undefined, id: string): CellResult<S> | undefined =>
  result?.cells.find((c) => c.id === id)

// ------------------------------------------------------------------------------------------------- sections

const throughputSection = (result: Throughput): string[] => {
  const { config } = result
  const rows = result.cells.map((c) => {
    const first = c.samples[0]
    const outcomes =
      first === undefined ? "" : `${grouped(first.valid)} / ${grouped(first.invalid)} / ${grouped(first.issues)}`
    const warm = c.samples.map(warmOf)
    const rate = first === undefined ? "" : grouped((first.checks / median(warm)) * 1000)
    return [label(c.id), grouped(first?.checks ?? 0), outcomes, spread(c.samples.map((s) => s.first)), spread(warm), rate]
  })
  return [
    "## Validation throughput",
    "",
    `Every \`example\` and \`default\` next to a schema in ${config.corpus.documents} OpenAPI documents of the corpus (${grouped(config.corpus.checks)} checks; the ${grouped(config.corpus.standaloneChecks)} whose schema has no \`$ref\` for the standalone APIs). The first pass compiles and validates, cold; a warm pass validates with everything compiled (${config.warmPasses} warm passes per process, their median). Median of ${config.rounds} fresh processes per row, with the range.`,
    "",
    ...table(["Validator", "Checks", "Valid / invalid / issues", "First pass", "Warm pass", "Warm checks/s"], rows),
    "",
    environmentLine(result.environment),
  ]
}

const compileSection = (result: Compile): string[] => {
  const rows = result.cells.map((c) => {
    const first = c.samples[0]
    const issues = first?.issues ?? null
    return [label(c.id), grouped(first?.schemas ?? 0), issues === null ? "–" : grouped(issues), spread(c.samples.map((s) => s.ms))]
  })
  return [
    "## Compile time",
    "",
    `The schemas of the same checks compiled without validating: \`prepare\` and \`ajv.compile\` for standalone schemas, \`nodeAt\` and \`ajv.getSchema\` (after \`addSchema\` of the document) for document schemas; validator construction included. jv reports a compile issue on the first check, not when preparing (–). Median of ${result.config.rounds} fresh processes per row, with the range.`,
    "",
    ...table(["Validator", "Schemas", "Not compiled", "Compile"], rows),
    "",
    environmentLine(result.environment),
  ]
}

const startupSection = (result: Startup): string[] => {
  const floor = median(cell(result, "none")?.samples.map((s) => s.processMs) ?? [0])
  const rows = result.cells.map((c) => {
    const process = c.samples.map((s) => s.processMs)
    const over = c.id === "none" ? "–" : ms(Math.max(0, median(process) - floor))
    return [label(c.id), spread(c.samples.map((s) => s.importMs)), spread(process), over]
  })
  return [
    "## Import and startup",
    "",
    `A fresh Node process imports one entry (the build in \`dist/\`): the import time inside the process, the wall time of the whole process (spawn to exit) and what the import adds to a process that imports nothing. Median of ${result.config.rounds} processes per row, with the range.`,
    "",
    ...table(["Import", "Import time", "Process", "Over the floor"], rows),
    "",
    environmentLine(result.environment),
  ]
}

/** Nanoseconds with one decimal. */
const ns = (value: number): string => value.toFixed(1)

const formatsSection = (result: Formats): string[] => {
  const { baseline, formats, tools } = result.config
  const of = (tool: string, format: string, pick: (s: FormatSample) => number): number =>
    median(cell(result, `${tool}/${format}`)?.samples.map(pick) ?? [Number.NaN])
  const ratio = (format: string, pick: (s: FormatSample) => number): string =>
    `${(of("jv", format, pick) / of("baseline", format, pick)).toFixed(2)}`
  const valid = (s: FormatSample): number => s.validNs
  const invalid = (s: FormatSample): number => s.invalidNs
  const rows = formats.map((format) => [
    `\`${format}\``,
    ...tools.map((tool) => ns(of(tool, format, valid))),
    ratio(format, valid),
    ...tools.map((tool) => ns(of(tool, format, invalid))),
    ratio(format, invalid),
  ])
  const names = tools.map((tool) => (tool === "baseline" ? `jv ${baseline}` : tool))
  return [
    "## Format checks",
    "",
    `One check of a string format on realistic values (\`lib/format-samples.ts\`: valid values, and near misses that fail), in nanoseconds per check: jv's checkers in the working tree (jv), those of jv at revision ${baseline} (the baseline) and ajv-formats' "full" mode as Ajv calls it. Per process the median of nine batches of 200,000 calls after a warm-up; median of ${result.config.rounds} fresh processes per cell. The ratio is jv over the baseline (below 1: faster).`,
    "",
    ...table(
      ["Format", ...names.map((n) => `Valid: ${n}`), "Ratio", ...names.map((n) => `Invalid: ${n}`), "Ratio"],
      rows,
    ),
    "",
    environmentLine(result.environment),
  ]
}

const versionsLine = (results: readonly (Result<unknown, unknown> | undefined)[]): string => {
  const versions = results.find((r) => r !== undefined)?.versions ?? {}
  return `Versions: ${Object.entries(versions)
    .map(([name, version]) => `${name} ${version}`)
    .join(", ")}.`
}

const benchReadme = (throughput?: Throughput, compile?: Compile, startup?: Startup, formats?: Formats): string => {
  const sections = [
    throughput && throughputSection(throughput),
    compile && compileSection(compile),
    startup && startupSection(startup),
    formats && formatsSection(formats),
  ].filter((s) => s !== undefined)
  return [
    "# @api-spec/jv benchmarks",
    "",
    "<!-- Generated by `pnpm report` from `results/*.json`: do not edit. -->",
    "",
    "jv against Ajv on the examples of real OpenAPI documents. Every subject validates with all errors and formats, one validator per document and the document's dialect (draft 4 for OpenAPI 2.0 and 3.0, 2020-12 for 3.1 and later; Ajv through ajv-draft-04 and Ajv2020 with `strict: false`, as Spectral runs it). jv's standalone API is `SchemaValidator.check(schema, value)` and its document API `DocumentValidator.nodeAt(pointer)` then `check(node, value)`; Ajv's are `ajv.validate(schema, value)` and `ajv.getSchema(\"doc#<pointer>\")` after `ajv.addSchema(document)` (Ajv gets a copy of the document without `example`/`examples` annotations, since it registers ids found inside example values and fails on duplicates). jv also checks each schema against its meta-schema, as Spectral does; Ajv validates the document schemas without that check. A check whose schema does not compile counts as an issue for both.",
    "",
    "Each cell runs in a fresh process; the cells are interleaved and their order is reversed every round.",
    "",
    "The benchmark scripts are at the top of this project; the runner, the workers, the subjects, the corpus loading and the format samples are in `lib/`. `formats.ts` extracts its baseline revision into the repository's `temp/jv-bench/`.",
    "",
    "```bash",
    "pnpm --filter @api-spec/jv build",
    "cd packages/jv/bench",
    "pnpm bench              # every benchmark, then the report",
    "pnpm bench:throughput   # results/throughput.json",
    "pnpm bench:compile      # results/compile.json",
    "pnpm bench:startup      # results/startup.json",
    "pnpm bench:formats      # results/formats.json (--baseline <git revision>, default HEAD)",
    "pnpm report             # this file and the summary in ../README.md",
    "```",
    "",
    "`ASPEC_LINT_CORPUS` is the corpus directory (default `../speclint-poc/corpus/cache` next to the repository); without it the corpus benchmarks skip. `BENCH_ROUNDS` sets the number of rounds.",
    "",
    ...sections.flatMap((s) => [...s, ""]),
    versionsLine([throughput, compile, startup]),
    "",
  ].join("\n")
}

// ------------------------------------------------------------------------------------------- README summary

const pair = <S>(result: Result<S, unknown> | undefined, api: string, value: (c: CellResult<S>) => number): [string, string] => {
  const jv = cell(result, `jv-${api}`)
  const ajv = cell(result, `ajv-${api}`)
  return [jv === undefined ? "–" : ms(value(jv)), ajv === undefined ? "–" : ms(value(ajv))]
}

const summary = (throughput?: Throughput, compile?: Compile, startup?: Startup): string => {
  const rows: string[][] = []
  if (throughput !== undefined) {
    const { checks, standaloneChecks } = throughput.config.corpus
    const first = (c: CellResult<ThroughputSample>): number => median(c.samples.map((s) => s.first))
    const warm = (c: CellResult<ThroughputSample>): number => median(c.samples.map(warmOf))
    rows.push([`Document schemas, first pass (${grouped(checks)} checks)`, ...pair(throughput, "document", first)])
    rows.push([`Document schemas, warm pass`, ...pair(throughput, "document", warm)])
    rows.push([`Standalone schemas, first pass (${grouped(standaloneChecks)} checks)`, ...pair(throughput, "schema", first)])
    rows.push([`Standalone schemas, warm pass`, ...pair(throughput, "schema", warm)])
  }
  if (compile !== undefined)
    rows.push([`Compile the document schemas`, ...pair(compile, "document", (c) => median(c.samples.map((s) => s.ms)))])
  if (startup !== undefined) {
    const importOf = (id: string): string => {
      const c = cell(startup, id)
      return c === undefined ? "–" : ms(median(c.samples.map((s) => s.importMs)))
    }
    rows.push(["Import", importOf("jv"), importOf("ajv")])
  }
  const env = (throughput ?? compile ?? startup)?.environment
  const where = env === undefined ? "" : ` on ${env.cpu}, Node ${env.node}`
  const corpus = throughput ?? compile
  const workload =
    corpus === undefined
      ? ""
      : ` The workload is every \`example\` and \`default\` next to a schema in ${corpus.config.corpus.documents} real OpenAPI documents.`
  return [
    "## Benchmark",
    "",
    ...table(["", "jv", "Ajv"], rows),
    "",
    `Medians of fresh processes${where}; lower is better.${workload} Method, ranges and environment: [bench/](bench/README.md).`,
  ].join("\n")
}

const START = "<!-- bench:summary:start -->"
const END = "<!-- bench:summary:end -->"

const withSummary = (file: string, content: string): string => {
  const text = readFileSync(file, "utf8")
  const start = text.indexOf(START)
  const end = text.indexOf(END)
  if (start < 0 || end < start) throw new Error(`${file}: no ${START} … ${END} markers`)
  return `${text.slice(0, start + START.length)}\n${content}\n${text.slice(end)}`
}

const throughput = read<Throughput>("throughput")
const compile = read<Compile>("compile")
const startup = read<Startup>("startup")
const formats = read<Formats>("formats")
const PACKAGE_README = join(BENCH, "../README.md")
const outputs: [string, string][] = [
  [join(BENCH, "README.md"), benchReadme(throughput, compile, startup, formats)],
  [PACKAGE_README, withSummary(PACKAGE_README, summary(throughput, compile, startup))],
]

if (process.argv.includes("--check")) {
  const stale = outputs.filter(([file, text]) => !existsSync(file) || readFileSync(file, "utf8") !== text)
  for (const [file] of stale) console.error(`${file} is not what the results give: run \`pnpm report\` in bench/`)
  if (stale.length > 0) process.exitCode = 1
} else {
  for (const [file, text] of outputs) writeFileSync(file, text)
}
