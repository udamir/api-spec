// Renders the benchmark's Markdown from the results: `README.md` here (`lib/template.md` with every `{{token}}` replaced
// by a table or a line made from `results/*.json`) and the summary in the package's README, between
// `<!-- bench:summary:start -->` and `<!-- bench:summary:end -->`. The output depends on the result files only.
//   node report.ts            (`pnpm report`) writes both
//   node report.ts --check    (`pnpm report:check`) fails when either is not what the results give

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { Environment, TimingCell } from "./lib/results.ts"

const HERE = import.meta.dirname
const RESULTS = join(HERE, "results")
const TEMPLATE = join(HERE, "lib", "template.md")
const OUTPUT = join(HERE, "README.md")
const PACKAGE_README = join(HERE, "..", "README.md")
const START = "<!-- bench:summary:start -->"
const END = "<!-- bench:summary:end -->"

interface Result {
  readonly bench: string
  readonly environment: Environment
  readonly method?: { readonly rounds?: number; readonly build?: string }
  readonly [key: string]: unknown
}

const results = new Map<string, Result>(
  readdirSync(RESULTS)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => {
      const result = JSON.parse(readFileSync(join(RESULTS, file), "utf8")) as Result
      return [result.bench, result]
    }),
)

const versions = (
  JSON.parse(readFileSync(join(HERE, "package.json"), "utf8")) as {
    devDependencies: Record<string, string>
  }
).devDependencies
const JS_YAML = `js-yaml ${versions["js-yaml"] ?? ""}`
const YAML = `yaml ${versions["yaml"] ?? ""}`

// formatting: numbers as recorded (no locale), thousands grouped

const grouped = (value: number): string => {
  const [whole = "", fraction] = String(value).split(".")
  const sign = whole.startsWith("-") ? "-" : ""
  const digits = whole.replace("-", "").replace(/\B(?=(\d{3})+(?!\d))/g, ",")
  return `${sign}${digits}${fraction === undefined ? "" : `.${fraction}`}`
}
const ms = (value: number): string => `${grouped(value)} ms`
const mb = (value: number): string =>
  value >= 1000 ? `${(Math.round(value / 100) / 10).toFixed(1)} GB` : `${grouped(value)} MB`
const percent = (value: number): string => `${Math.round(value * 100)} %`
const row = (cells: readonly string[]): string => `| ${cells.join(" | ")} |`
const table = (header: readonly string[], rows: readonly (readonly string[])[]): string =>
  [row(header), row(header.map(() => "---")), ...rows.map(row)].join("\n")

/** The script that writes a result (`pnpm patch` is pnpm's own command). */
const script = (bench: string): string => (bench === "patch" ? "patch:bench" : bench)
const missing = (bench: string): string => `_No results yet: run \`pnpm ${script(bench)}\` in \`bench/\`._`

const result = (bench: string): Result | undefined => results.get(bench)

/** "Measured on <date> on Node <version>[, <machine>][, load average <range>][; <n> rounds][, from <build>]." */
const environmentLine = (bench: string): string => {
  const found = result(bench)
  if (found === undefined) return ""
  const { date, node, machine, loads } = found.environment
  const parts = [`Measured on ${date} on Node ${node.replace(/^v/, "")}`]
  if (machine !== null) parts.push(machine)
  if (loads.length > 0) {
    const low = Math.min(...loads)
    const high = Math.max(...loads)
    parts.push(`load average ${low === high ? low.toFixed(1) : `${low.toFixed(1)}–${high.toFixed(1)}`}`)
  }
  const method = found.method
  const rounds = method?.rounds === undefined ? "" : `; medians of ${method.rounds} rounds`
  const build =
    method?.build === undefined ? "" : `, \`@api-spec/yaml\` from its ${method.build === "dist" ? "build" : "source"}`
  return `${parts.join(", ")}${rounds}${build}.`
}

// timing tables: one row per input, one column per cell

interface Column {
  readonly cell: string
  readonly header: string
}

const timing = (bench: string): readonly TimingCell[] => (result(bench)?.["cells"] as TimingCell[] | undefined) ?? []

const cellText = (cell: TimingCell | undefined): string => {
  if (cell === undefined) return ""
  const gc = cell.gcShare === null ? "" : `, GC ${percent(cell.gcShare)}`
  return `${ms(cell.medianMs)}, ${mb(cell.allocatedMB)}${gc}`
}

const pivot = (bench: string, inputs: Record<string, string>, columns: readonly Column[]): string => {
  const cells = timing(bench)
  if (cells.length === 0) return missing(bench)
  const rows = Object.entries(inputs)
    .filter(([input]) => cells.some((cell) => cell.input === input))
    .map(([input, label]) => [
      label,
      ...columns.map((column) => cellText(cells.find((cell) => cell.input === input && cell.cell === column.cell))),
    ])
  return table(["Input", ...columns.map((column) => column.header)], rows)
}

const CORPUS = "Corpus, 49 YAML documents (17.2 MB)"
const STRIPE = "Stripe (3.6 MB)"
const READ_INPUTS = { corpus: CORPUS, stripe: STRIPE }

const TABLES: Record<string, () => string> = {
  scanner: () =>
    pivot("scanner", READ_INPUTS, [
      { cell: "events", header: "Events" },
      { cell: "events+values", header: "Events + every value and anchor read" },
      { cell: "js-yaml", header: "js-yaml `load` (data)" },
      { cell: "yaml", header: "yaml `parse` (data)" },
      { cell: "yaml-cst", header: "yaml `Parser` (CST)" },
    ]),
  parse: () =>
    pivot("parse", READ_INPUTS, [
      { cell: "parse", header: "`parse`" },
      { cell: "events", header: "events + values" },
      { cell: "js-yaml", header: "js-yaml `load`" },
      { cell: "yaml", header: "yaml `parse`" },
    ]),
  document: () =>
    pivot("document", READ_INPUTS, [
      { cell: "json-model", header: "`json-model`" },
      { cell: "json-model+ranges", header: "`+ranges`" },
      { cell: "comments", header: "`comments`" },
      { cell: "parse", header: "`parse` (data)" },
      { cell: "cli", header: `CLI on ${YAML}` },
      { cell: "yaml", header: "yaml `parseDocument`" },
    ]),
  patch: () =>
    pivot(
      "patch",
      {
        fixtures: "29 CLI fixtures, 3 edits and a key order each",
        corpus: "49 YAML documents (17.2 MB), one edit each",
        stripe: "Stripe (3.6 MB), one edit",
      },
      [
        { cell: "patch", header: "`patch`" },
        { cell: "editYaml", header: `CLI \`editYaml\` (${YAML})` },
        { cell: "floor", header: "floor" },
      ],
    ),
  emit: () => emitTable(),
  competitors: () => competitorsTable(),
  "conformance-suite": () => suiteTable(),
  "conformance-corpus": () => corpusTable(),
  "conformance-depth": () => depthTable(),
  deep: () => deepTable(),
  "parse-differential": () => parseDifferentialTable(),
  "document-differential": () => causeTable("document-differential", "inputs"),
  "patch-differential": () => causeTable("patch-differential", "runs"),
  "history-yaml-1.2.2": () => historyTable("history-yaml-1.2.2"),
}

// the writer

interface EmitCell {
  readonly writer: string
  readonly kind: string
  readonly input: string
  readonly calls: number
  readonly medianMs: number
  readonly nsPerCall: number | null
  readonly allocatedMB: number
  readonly gcShare: number
}

const WRITERS = ["@api-spec/yaml", "viewer yamlString", "js-yaml 5.6.0", "yaml 2.9.1", "JSON.stringify"]
const GROUPS = ["scalar stripe", "key stripe", "document stripe", "document corpus"]
const FUNCTIONS: Record<string, Record<string, string>> = {
  "@api-spec/yaml": { scalar: "`yamlScalar`", key: "`yamlKey`", document: "`stringify`" },
  "viewer yamlString": { scalar: "`yamlString`", key: "`yamlString`" },
  "js-yaml 5.6.0": { scalar: "`dump`", key: "`dump`", document: "`dump`" },
  "yaml 2.9.1": { scalar: "`stringify`", key: "`stringify`", document: "`stringify`" },
  "JSON.stringify": { document: "" },
}
const WRITER_NAMES: Record<string, string> = {
  "@api-spec/yaml": "`@api-spec/yaml`",
  "viewer yamlString": "viewer",
  "js-yaml 5.6.0": "js-yaml",
  "yaml 2.9.1": "yaml",
  "JSON.stringify": "`JSON.stringify`",
}

const emitCells = (): readonly EmitCell[] => (result("emit")?.["cells"] as EmitCell[] | undefined) ?? []

const work = (cell: EmitCell): string => {
  if (cell.kind === "scalar") return `${grouped(cell.calls)} scalars`
  if (cell.kind === "key") return `${grouped(cell.calls)} keys`
  return cell.input === "stripe" ? "Stripe" : `${grouped(cell.calls)} documents`
}

const emitTable = (): string => {
  const cells = [...emitCells()].sort(
    (a, b) =>
      GROUPS.indexOf(`${a.kind} ${a.input}`) - GROUPS.indexOf(`${b.kind} ${b.input}`) ||
      WRITERS.indexOf(a.writer) - WRITERS.indexOf(b.writer),
  )
  if (cells.length === 0) return missing("emit")
  return table(
    ["Writer", "Work", "ms per pass", "ns per call", "Allocated per pass", "GC share"],
    cells.map((cell) => [
      `${WRITER_NAMES[cell.writer] ?? cell.writer} ${FUNCTIONS[cell.writer]?.[cell.kind] ?? ""}`.trim(),
      work(cell),
      grouped(cell.medianMs),
      cell.nsPerCall === null ? "" : grouped(cell.nsPerCall),
      mb(cell.allocatedMB),
      percent(cell.gcShare),
    ]),
  )
}

// the parser comparison

interface CompetitorCell {
  readonly input: string
  readonly parser: string
  readonly capability: string
  readonly error: string | null
  readonly medianMs: number | null
  readonly minMs: number | null
  readonly maxMs: number | null
  readonly allocatedMB: number | null
  readonly gcShare: number | null
  readonly rssMB: number | null
}

const competitorsTable = (): string => {
  const cells = (result("competitors")?.["cells"] as CompetitorCell[] | undefined) ?? []
  if (cells.length === 0) return missing("competitors")
  return table(
    ["Input", "Parser", "Gives", "Median (min–max)", "Allocated", "GC share", "Max RSS"],
    cells.map((cell) =>
      cell.error !== null || cell.medianMs === null
        ? [cell.input, cell.parser, cell.capability, cell.error?.split("\n")[0] ?? "", "", "", ""]
        : [
            cell.input,
            cell.parser,
            cell.capability,
            `${ms(cell.medianMs)} (${grouped(cell.minMs ?? 0)}–${grouped(cell.maxMs ?? 0)})`,
            cell.allocatedMB === null ? "" : mb(cell.allocatedMB),
            cell.gcShare === null ? "" : percent(cell.gcShare),
            cell.rssMB === null ? "" : mb(cell.rssMB),
          ],
    ),
  )
}

// conformance

interface Conformance {
  readonly suite: {
    readonly cases: number
    readonly rows: readonly {
      parser: string
      valid: number
      validPassed: number
      invalid: number
      invalidPassed: number
      threw: number
    }[]
  }
  readonly corpus: {
    readonly documents: number
    readonly rows: readonly { parser: string; threw: number; errors: number }[]
  }
  readonly depth: {
    readonly probed: readonly number[]
    readonly rows: readonly { parser: string; reads: number; failsAt: number | null; error: string | null }[]
  }
}

const READERS: Record<string, string> = {
  "@api-spec/yaml parse": "`@api-spec/yaml` `parse`",
  "@stoplight/yaml": "`@stoplight/yaml` 4.3.0",
  "js-yaml": JS_YAML,
  "yaml (eemeli)": YAML,
}

const conformance = (): Conformance | undefined => result("conformance") as unknown as Conformance | undefined

const suiteTable = (): string => {
  const found = conformance()
  if (found === undefined) return missing("conformance")
  return table(
    ["Reader", "Valid", "Invalid", "Threw"],
    found.suite.rows.map((r) => [
      READERS[r.parser] ?? r.parser,
      `${r.validPassed} / ${r.valid}`,
      `${r.invalidPassed} / ${r.invalid}`,
      String(r.threw),
    ]),
  )
}

const corpusTable = (): string => {
  const found = conformance()
  if (found === undefined) return missing("conformance")
  return table(
    ["Reader", `Throws (of ${found.corpus.documents})`, "Reports an error"],
    found.corpus.rows.map((r) => [READERS[r.parser] ?? r.parser, String(r.threw), String(r.errors)]),
  )
}

const depthText = (r: Conformance["depth"]["rows"][number]): [string, string] => [
  r.reads === 0 ? "none of the depths probed" : grouped(r.reads),
  r.failsAt === null ? "-" : `${grouped(r.failsAt)} (${r.error ?? ""})`,
]

const depthTable = (): string => {
  const found = conformance()
  if (found === undefined) return missing("conformance")
  return table(
    ["Reader", "Reads", "Fails at"],
    found.depth.rows.map((r) => [READERS[r.parser] ?? r.parser, ...depthText(r)]),
  )
}

// depth of the event parser

const SHAPES: Record<string, string> = {
  flowSeq: "flow sequences",
  flowMap: "flow maps",
  blockSeq: "compact block sequences",
  explicitKey: "explicit keys",
  flowPairs: "single-pair flow mappings",
  mixed: "flow maps in flow sequences",
  anchorChain: "an anchor chain",
  wideMap: "a wide map",
  wideSeq: "a wide flow sequence",
  aliasChain: "an alias chain",
  manyAliases: "aliases of one anchor",
  longPlain: "a plain scalar",
  longDouble: "a double-quoted scalar",
  longLiteral: "a literal block scalar",
  longFolded: "a folded block scalar",
  multilinePlain: "a multi-line plain scalar",
}

const deepTable = (): string => {
  const rows =
    (result("deep")?.["rows"] as { shape: string; size: number; ms: number | null; error: string | null }[]) ?? []
  if (rows.length === 0) return missing("deep")
  return table(
    ["Shape", "Levels, entries or repetitions", "Every event produced"],
    rows.map((r) => [SHAPES[r.shape] ?? r.shape, grouped(r.size), r.error ?? ms(r.ms ?? 0)]),
  )
}

// differentials

const parseDifferentialTable = (): string => {
  const found = result("parse-differential")
  if (found === undefined) return missing("parse:differential")
  const files = found["files"] as number
  const readers = found["readers"] as { reader: string; differing: number }[]
  return table(
    ["Against", "Files that differ"],
    readers.map((r) => [r.reader === "yaml" ? YAML : JS_YAML, `${grouped(r.differing)} of ${grouped(files)}`]),
  )
}

const SOURCES: Record<string, string> = {
  cli: "CLI fixtures",
  corpus: "Corpus",
  "test-corpus": "Test corpus",
  suite: "Suite",
  fuzz: "Fuzz",
}

const causeTable = (bench: string, totalsKey: string): string => {
  const found = result(bench)
  if (found === undefined) return missing(bench.replace("-", ":"))
  const causes = found["causes"] as { source: string; cause: string; count: number }[]
  const totals = found[totalsKey] as Record<string, number>
  const sources = Object.keys(totals).filter((source) => causes.some((c) => c.source === source))
  const names = [...new Set(causes.map((c) => c.cause))]
  const rows = names.map((name) => [
    name,
    ...sources.map((source) => {
      const count = causes.find((c) => c.cause === name && c.source === source)?.count
      return count === undefined ? "" : grouped(count)
    }),
  ])
  return table(
    ["Cause", ...sources.map((source) => `${SOURCES[source] ?? source} (${grouped(totals[source] ?? 0)})`)],
    rows,
  )
}

const historyTable = (bench: string): string => {
  const found = result(bench)
  if (found === undefined) return missing(bench)
  return table(found["columns"] as string[], found["rows"] as string[][])
}

// lines

const suiteLine = (bench: string): string => {
  const found = result(bench)
  if (found === undefined) return missing(bench.replace("-", ":"))
  const r = found as unknown as Record<string, number>
  const json = r["withJson"] === undefined ? "" : ` (with \`in.json\`: ${r["jsonPassed"]} / ${r["withJson"]})`
  return `**${r["validPassed"]} / ${r["valid"]} valid**${json}, **${r["invalidPassed"]} / ${r["invalid"]} invalid** (${found.environment.date})`
}

const LINES: Record<string, () => string> = {
  "scanner-suite": () => suiteLine("scanner-suite"),
  "parse-suite": () => suiteLine("parse-suite"),
  "history-title": () => `${(result("history-yaml-1.2.2")?.["title"] as string | undefined) ?? ""}.`,
}

// the summary

const cellOf = (bench: string, input: string, cell: string): TimingCell | undefined =>
  timing(bench).find((c) => c.input === input && c.cell === cell)
const emitOf = (writer: string, kind: string, input: string): EmitCell | undefined =>
  emitCells().find((c) => c.writer === writer && c.kind === kind && c.input === input)

/** Whole milliseconds from 100 up, as recorded below. */
const brief = (value: number): string => ms(value >= 100 ? Math.round(value) : value)
const short = (cell: TimingCell | undefined): string =>
  cell === undefined ? "" : `${brief(cell.medianMs)}, ${mb(cell.allocatedMB)}`
const written = (cell: EmitCell | undefined): string =>
  cell === undefined ? "" : `${brief(cell.medianMs)}, ${mb(cell.allocatedMB)}`
const perCall = (cell: EmitCell | undefined): string => (cell?.nsPerCall == null ? "" : `${grouped(cell.nsPerCall)} ns`)

const summary = (link: string): string => {
  const found = conformance()
  const suite = (parser: string): string => {
    const r = found?.suite.rows.find((x) => x.parser === parser)
    return r === undefined ? "" : `${r.validPassed} / ${r.valid}, ${r.invalidPassed} / ${r.invalid}`
  }
  const depth = (parser: string): string => {
    const r = found?.depth.rows.find((x) => x.parser === parser)
    if (r === undefined) return ""
    return r.failsAt === null ? `no limit (${grouped(r.reads)} levels probed)` : `fails at ${grouped(r.failsAt)}`
  }
  const rows = [
    [
      "Read 49 YAML API descriptions (17.2 MB) to data",
      ...["parse", "js-yaml", "yaml"].map((c) => short(cellOf("parse", "corpus", c))),
    ],
    [`Read ${STRIPE} to data`, ...["parse", "js-yaml", "yaml"].map((c) => short(cellOf("parse", "stripe", c)))],
    ["YAML test suite: valid, invalid cases right", ...["@api-spec/yaml parse", "js-yaml", "yaml (eemeli)"].map(suite)],
    ["Deepest flow sequence read", ...["@api-spec/yaml parse", "js-yaml", "yaml (eemeli)"].map(depth)],
    [
      "Write Stripe as a YAML document",
      ...["@api-spec/yaml", "js-yaml 5.6.0", "yaml 2.9.1"].map((w) => written(emitOf(w, "document", "stripe"))),
    ],
    [
      "Write one scalar (49,179 strings)",
      ...["@api-spec/yaml", "js-yaml 5.6.0", "yaml 2.9.1"].map((w) => perCall(emitOf(w, "scalar", "stripe"))),
    ],
  ]
  const dates = ["parse", "emit"].flatMap((bench) => result(bench)?.environment.date ?? []).sort()
  const node = result("parse")?.environment.node.replace(/^v/, "") ?? ""
  const span = dates.length === 0 ? "" : dates[0] === dates.at(-1) ? `${dates[0]}` : `${dates[0]} to ${dates.at(-1)}`
  return [
    table(["", "`@api-spec/yaml`", JS_YAML, YAML], rows),
    "",
    `Timings: medians of fresh processes, interleaved, on Node ${node}, measured ${span}, \`@api-spec/yaml\` from its build; the test suite and depth from \`checks/conformance.ts\` (${result("conformance")?.environment.date ?? "not run"}). Method and every result: ${link}.`,
  ].join("\n")
}

// rendering

const render = (template: string): string =>
  template.replace(/\{\{(table|env|line|summary)(?::([\w.+-]+))?\}\}/g, (_, kind: string, name: string | undefined) => {
    if (kind === "summary") return summary("the sections below")
    const key = name ?? ""
    if (kind === "env") return environmentLine(key)
    if (kind === "line") return (LINES[key] ?? (() => missing(key)))()
    return (TABLES[key] ?? (() => missing(key)))()
  })

const GENERATED =
  "<!-- Generated by `pnpm report` (report.ts) from results/*.json and lib/template.md: do not edit. -->\n\n"
const benchReadme = GENERATED + render(readFileSync(TEMPLATE, "utf8")).replace(/ +$/gm, "")

const packageReadme = (text: string): string => {
  const start = text.indexOf(START)
  const end = text.indexOf(END)
  if (start === -1 || end < start) throw new Error(`${PACKAGE_README}: the markers ${START} and ${END} are missing`)
  return `${text.slice(0, start + START.length)}\n${summary("[bench/README.md](bench/README.md)")}\n${text.slice(end)}`
}

const outputs: [string, string][] = [
  [OUTPUT, benchReadme],
  [PACKAGE_README, packageReadme(readFileSync(PACKAGE_README, "utf8"))],
]

if (process.argv.includes("--check")) {
  const stale = outputs.filter(([file, text]) => !existsSync(file) || readFileSync(file, "utf8") !== text)
  for (const [file] of stale) console.error(`${file} is not what the results give: run \`pnpm report\` in bench/`)
  if (stale.length > 0) process.exitCode = 1
} else {
  for (const [file, text] of outputs) writeFileSync(file, text)
}
