// Markdown from the results of `results/`: the summary and the raw samples of `run.ts` (`results/<scenario>.json`), the
// budgets (`budget.json`) and the results of the other benchmarks. Used by `report.ts`; every function is pure (the same
// files give the same text).

/** A block of Markdown: one paragraph, a table, a bulleted list or a code block, as Markdown source. */
export type Block =
  | { readonly paragraph: string }
  | { readonly table: { readonly header: readonly string[]; readonly rows: readonly (readonly string[])[] } }
  | { readonly list: readonly string[] }
  | { readonly code: { readonly lang: string; readonly text: string } }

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
  readonly ruleset: string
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

/** One row of the summary: a case of a scenario's results, under a label. */
export interface SummaryCase {
  readonly scenario: string
  readonly id: string
  readonly label: string
}

const machineOf = (result: ScenarioResult): string => {
  const machine = result.environment?.["machine"] as { readonly cpu?: string } | undefined
  return machine?.cpu ?? "an unrecorded machine"
}

/**
 * The summary table (median wall time, CPU and memory of each selected case) and the line that says where and when the
 * selected results were measured. Fails when a selected case has no results.
 */
export const renderSummary = (selection: readonly SummaryCase[], scenarios: readonly ScenarioResult[]): string => {
  const picked = selection.map((pick) => {
    const result = scenarios.find((scenario) => scenario.scenario === pick.scenario)
    const found = result?.cases.find((c) => c.id === pick.id)
    if (result === undefined || found === undefined) throw new Error(`no results for ${pick.scenario}: ${pick.id}`)
    return { pick, result, found }
  })
  const dates = [...new Set(picked.map(({ result }) => result.date.slice(0, 10)))].sort()
  const nodes = [...new Set(picked.map(({ result }) => (result.environment?.node ?? "").replace(/^v/, "")))].sort()
  const machines = [...new Set(picked.map(({ result }) => machineOf(result)))].sort()
  const table = renderBlock({
    table: {
      header: ["Case (cold process)", "Ruleset", "Wall time", "CPU", "Memory"],
      rows: picked.map(({ pick, found }) => [
        pick.label,
        `\`${found.ruleset}\``,
        `**${time(median(found.samples.map((s) => s.wall)))}**`,
        time(median(found.samples.map((s) => s.cpu))),
        mb(median(found.samples.map((s) => s.rss))),
      ]),
    },
  })
  const when = dates.length === 1 ? `on ${dates[0]}` : `from ${dates[0]} to ${dates.at(-1)}`
  return [
    table,
    `Medians of fresh \`aspec lint\` processes with \`--no-cache\` (memory: maximum resident set size), measured ${when} on ${machines.join(", ")} with Node ${nodes.join(", ")}.`,
  ].join("\n\n")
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
    `\`budget.json\`, checked by \`pnpm check\` (\`@api-spec/lint\`: \`pnpm bench:check\`) and re-recorded with \`pnpm budget:update\` on a quiet machine. Calibration ${budgets.calibration} ms: on another machine every budget is scaled by its calibration time against this one; a case fails beyond +25% (\`ASPEC_LINT_BUDGET_TOLERANCE\`).${recorded}`,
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
