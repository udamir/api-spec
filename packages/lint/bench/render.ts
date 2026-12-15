// Markdown from the results of `results/`: the records of measurement sessions (`results/records/*.json`), the raw
// samples of `run.ts` (`results/<scenario>.json`), the budgets (`budget.json`) and the results of the other
// benchmarks. Used by `report.ts`; every function is pure (the same files give the same text).

/** A block of a record: one paragraph, a table, a bulleted list or a code block, as Markdown source. */
export type Block =
  | { readonly paragraph: string }
  | { readonly table: { readonly header: readonly string[]; readonly rows: readonly (readonly string[])[] } }
  | { readonly list: readonly string[] }
  | { readonly code: { readonly lang: string; readonly text: string } }

/** A section of a record: an optional heading (below the record's own) and its blocks. */
export interface Section {
  readonly title: string | null
  readonly blocks: readonly Block[]
}

/** The environment a record states (null where the session did not record it). */
export interface RecordEnvironment {
  readonly commit: string | null
  readonly loadAverage: string | null
  readonly machine: string | null
  readonly node: string | null
}

/** One headline case of the package README: aspec lint against a vendor, same rules on the same input. */
export interface Headline {
  readonly case: string
  readonly aspecMs: number
  readonly vendor: string
  readonly vendorMs: number
}

/** A measurement session: what was measured, when, where, its summary and its sections. */
export interface SessionRecord {
  readonly date: string
  readonly environment: RecordEnvironment
  readonly headline?: readonly Headline[]
  readonly sections: readonly Section[]
  readonly summary: readonly Block[]
  readonly title: string
}

const cell = (text: string): string => (text === "" ? " " : ` ${text} `)
const tableRow = (cells: readonly string[]): string => `|${cells.map(cell).join("|")}|`

export const renderBlock = (block: Block): string => {
  if ("paragraph" in block) return block.paragraph
  if ("list" in block) return block.list.map((item) => `- ${item}`).join("\n")
  if ("code" in block) return `\`\`\`${block.code.lang}\n${block.code.text}\n\`\`\``
  const { header, rows } = block.table
  return [tableRow(header), `|${header.map(() => "---").join("|")}|`, ...rows.map(tableRow)].join("\n")
}

export const renderBlocks = (blocks: readonly Block[]): string => blocks.map(renderBlock).join("\n\n")

const recordedLine = (record: SessionRecord): string => {
  const { commit, loadAverage, machine, node } = record.environment
  const parts = [
    `recorded ${record.date}`,
    commit === null ? undefined : `commit ${commit}`,
    machine === null ? undefined : machine,
    node === null ? undefined : `Node ${node}`,
    loadAverage === null ? undefined : `load average ${loadAverage}`,
  ].filter((part) => part !== undefined)
  return `<sub>${parts.join(" · ")}</sub>`
}

/** A record as a `##` section: its own blocks, then its sections as `###` sections. */
export const renderRecord = (record: SessionRecord): string => {
  const parts = [`## ${record.title}`, recordedLine(record)]
  for (const section of record.sections) {
    if (section.title !== null) parts.push(`### ${section.title}`)
    if (section.blocks.length > 0) parts.push(renderBlocks(section.blocks))
  }
  return parts.join("\n\n")
}

const seconds = (ms: number): string => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`)
const ratio = (value: number): string => `${value >= 10 ? value.toFixed(0) : value.toFixed(1)}×`

/** The compact headline table of the package README. */
export const renderHeadline = (headline: readonly Headline[]): string =>
  renderBlock({
    table: {
      header: ["Case (cold process, same rules)", "aspec lint", "Vendor", "Faster"],
      rows: headline.map((h) => [
        h.case,
        `**${seconds(h.aspecMs)}**`,
        `${h.vendor}: ${seconds(h.vendorMs)}`,
        ratio(h.vendorMs / h.aspecMs),
      ]),
    },
  })

// Raw samples of `run.ts`.

interface Sample {
  readonly wall: number
  readonly cpu: number
  readonly rss: number
  readonly exits: readonly number[]
  readonly results: number | null
  readonly failures: readonly string[]
}

interface CaseResult {
  readonly id: string
  readonly tool: string
  readonly input: string
  readonly samples: readonly Sample[]
}

/** The results file of one scenario of `run.ts`. */
export interface ScenarioResult {
  readonly scenario: string
  readonly runs: number
  readonly date: string
  readonly cases: readonly CaseResult[]
  readonly loadAverageAtStart?: readonly number[]
  readonly environment?: { readonly loadAverage: readonly number[] | null; readonly node: string } & Record<
    string,
    unknown
  >
}

const median = (values: readonly number[]): number => {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? Number.NaN)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
}
const time = (ms: number): string => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`)
const mb = (bytes: number): string => `${Math.round(bytes / 1048576)} MB`
const count = (n: number | null): string => (n === null ? "?" : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ","))

const load = (values: readonly number[] | null): string => (values === null ? "not recorded" : values.join(" / "))

const scenarioRow = (c: CaseResult): string[] => {
  const walls = c.samples.map((s) => s.wall)
  const failures = [...new Set(c.samples.flatMap((s) => s.failures))]
  return [
    c.id,
    c.input,
    `${time(median(walls))} (${time(Math.min(...walls))}–${time(Math.max(...walls))}, n=${walls.length})`,
    time(median(c.samples.map((s) => s.cpu))),
    mb(median(c.samples.map((s) => s.rss))),
    [...new Set(c.samples.map((s) => s.results))].map(count).join(" / "),
    [...new Set(c.samples.flatMap((s) => s.exits))].join(", "),
    failures.join("; ").replaceAll("|", "\\|").replaceAll("\n", " ").slice(0, 300),
  ]
}

/** One scenario's cases: median wall time with the range, median CPU and RSS, result counts, exits, failures. */
export const renderScenario = (result: ScenarioResult): string => {
  const env = result.environment
  const atStart =
    result.loadAverageAtStart === undefined ? "" : ` (${result.loadAverageAtStart.join(" / ")} at the start)`
  const where =
    env === undefined ? "" : `, Node ${env.node.replace(/^v/, "")}, load average ${load(env.loadAverage)}${atStart}`
  return [
    `### ${result.scenario} (${result.date.slice(0, 10)}${where}; n = measured runs, after one unmeasured warm-up run)`,
    renderBlock({
      table: {
        header: [
          "case",
          "input",
          "wall, median (min–max)",
          "CPU, median",
          "max RSS, median",
          "results",
          "exit",
          "failures",
        ],
        rows: result.cases.map(scenarioRow),
      },
    }),
  ].join("\n\n")
}

// Budgets.

export interface Budgets {
  readonly calibration: number
  readonly cases: Readonly<Record<string, number>>
  readonly environment?: {
    readonly date: string
    readonly node: string
    readonly loadAverage: readonly number[] | null
  }
}

export const renderBudgets = (budgets: Budgets): string => {
  const env = budgets.environment
  const recorded =
    env === undefined
      ? ""
      : ` Recorded on ${env.date.slice(0, 10)} with Node ${env.node.replace(/^v/, "")}, load average ${load(env.loadAverage)}.`
  return [
    `\`budget.json\`, checked by \`pnpm check\` (\`@api-spec/lint\`: \`pnpm bench:check\`) and re-recorded with \`pnpm budget:update\` on a quiet machine. Calibration ${budgets.calibration} ms: on another machine every budget is scaled by its calibration time against this one; a case fails beyond +25% (\`FAST_LINT_BUDGET_TOLERANCE\`).${recorded}`,
    renderBlock({
      table: {
        header: ["Case", "Budget"],
        rows: Object.entries(budgets.cases).map(([name, ms]) => [name, `${ms} ms`]),
      },
    }),
  ].join("\n\n")
}

// The other benchmarks: any results file written by `writeResults`.

/** A generic results file: the benchmark, its arguments, the environment and its data. */
export interface GenericResult {
  readonly benchmark: string
  readonly args: readonly string[]
  readonly environment: { readonly date: string; readonly node: string; readonly loadAverage: readonly number[] | null }
  readonly [key: string]: unknown
}

const scalar = (value: unknown): string =>
  typeof value === "object" && value !== null ? `\`${JSON.stringify(value)}\`` : String(value)

const objectsTable = (rows: readonly Record<string, unknown>[]): string => {
  const header = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  return renderBlock({ table: { header, rows: rows.map((row) => header.map((key) => scalar(row[key] ?? ""))) } })
}

const isObjectArray = (value: unknown): value is Record<string, unknown>[] =>
  Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "object" && item !== null)

export const renderGeneric = (result: GenericResult): string => {
  const { benchmark, args, environment, ...data } = result
  const head = `### ${benchmark} (${environment.date.slice(0, 10)}, Node ${environment.node.replace(/^v/, "")}, load average ${load(environment.loadAverage)})`
  const parts = [head, `Arguments: ${args.length === 0 ? "none" : args.map((arg) => `\`${arg}\``).join(" ")}.`]
  const scalars = Object.entries(data).filter(([, value]) => !isObjectArray(value))
  if (scalars.length > 0) parts.push(scalars.map(([key, value]) => `- ${key}: ${scalar(value)}`).join("\n"))
  for (const [key, value] of Object.entries(data))
    if (isObjectArray(value)) parts.push(`${key}:\n\n${objectsTable(value)}`)
  return parts.join("\n\n")
}

// aspec lint against vacuum (the `vacuum` scenario of `run.ts`): the same vacuum ruleset on the same documents.

/** Median wall, CPU and RSS of a case, and its distinct result counts. */
const stats = (c: CaseResult) => ({
  wall: median(c.samples.map((s) => s.wall)),
  cpu: median(c.samples.map((s) => s.cpu)),
  rss: median(c.samples.map((s) => s.rss)),
  results: [...new Set(c.samples.map((s) => s.results))].map(count).join(" / "),
})

/** Per input: each aspec lint case against vacuum's, with the wall-time ratio. */
export const vacuumRows = (result: ScenarioResult): string[][] => {
  const inputs = [...new Set(result.cases.map((c) => c.input))]
  return inputs.flatMap((input) => {
    const vendor = result.cases.find((c) => c.input === input && c.tool === "vacuum")
    if (vendor === undefined) return []
    const v = stats(vendor)
    return result.cases
      .filter((c) => c.input === input && c.tool !== "vacuum")
      .map((c) => {
        const a = stats(c)
        const mode = /\b(w1|auto)$/.exec(c.id)?.[1]
        return [
          `${input}${mode === undefined ? "" : mode === "w1" ? ", `--workers 1`" : ", `--workers auto`"}`,
          `**${time(a.wall)}** (CPU ${time(a.cpu)}, ${mb(a.rss)})`,
          `${time(v.wall)} (CPU ${time(v.cpu)}, ${mb(v.rss)})`,
          `${(v.wall / a.wall).toFixed(1)}×`,
          `${a.results} / ${v.results}`,
        ]
      })
  })
}

/** `vendor`: the measured vacuum, e.g. `vacuum 0.43.1` (the pin of this project's `@quobix/vacuum`). */
export const renderVacuum = (result: ScenarioResult, vendor: string): string =>
  renderBlock({
    table: {
      header: ["Input (vacuum OWASP ruleset)", "aspec lint", vendor, "Faster (wall)", "Results (aspec lint / vacuum)"],
      rows: vacuumRows(result),
    },
  })

/** Headline rows of the vacuum scenario: GitHub and the OpenAPI corpus with `--workers auto`. */
export const vacuumHeadline = (result: ScenarioResult, vendor: string): Headline[] => {
  const wall = (id: string): number => {
    const c = result.cases.find((x) => x.id === id)
    return c === undefined ? Number.NaN : Math.round(median(c.samples.map((s) => s.wall)))
  }
  const corpus = result.cases.find((c) => c.tool === "vacuum" && c.input.startsWith("OpenAPI corpus"))
  return [
    {
      case: "GitHub description, vacuum `owasp` ruleset",
      aspecMs: wall("oas-github_com_api_github_com.json fast-lint vacuum OWASP"),
      vendor,
      vendorMs: wall("oas-github_com_api_github_com.json vacuum OWASP"),
    },
    ...(corpus === undefined
      ? []
      : [
          {
            case: `${corpus.input.replace(/\((\d+)\)/, "($1 documents)")}, vacuum \`owasp\`, \`--workers auto\``,
            aspecMs: wall(`${corpus.input} fast-lint vacuum OWASP auto`),
            vendor,
            vendorMs: wall(corpus.id),
          },
        ]),
  ]
}
