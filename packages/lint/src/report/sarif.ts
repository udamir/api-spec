// `sarif`: a SARIF 2.1.0 log, built with node-sarif-builder. One run per tool: the native engine's run (`aspec`, with
// `toolVersion` and `toolInformationUri`) first when it has results or no tool has any, then a run per external tool in
// the order of its first result. A run's `tool.driver.rules` lists the rules its results name: those the options
// describe, in the options' order, then the others in the order of their first result; each result points at its rule
// with `ruleId` and `ruleIndex`. Results carry their level (errors `error`, warnings `warning`, infos and hints
// `note`), message, physical location (artifact URI and 1-based region, `endColumn` after the last character, columns
// in UTF-16 code units) and related locations (the `$ref` the node was reached through, further locations); the run
// lists the artifacts. Artifact URIs: relative paths percent-encoded per segment, absolute paths outside `cwd` as
// `file:` URLs, URLs as they are.

import type { SarifResultBuilder, SarifRuleBuilder, SarifRunBuilder } from "node-sarif-builder"
import type { LintResult, Range, RelatedLocation, SeverityNumber } from "../core/index.ts"
import { sarifBuilders } from "./lazy.ts"
import { sourceUri } from "./location.ts"
import { RuleIndex, ruleIndex } from "./rules.ts"
import type { FormatOptions } from "./types.ts"

type ResultOptions = NonNullable<ConstructorParameters<typeof SarifResultBuilder>[0]>
type Location = NonNullable<ResultOptions["locations"]>[number]
type Level = NonNullable<ResultOptions["level"]>

const SCHEMA = "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json"

const NATIVE_TOOL = "aspec"

const LEVELS: Readonly<Record<SeverityNumber, Level>> = { 0: "error", 1: "warning", 2: "note", 3: "note" }

const region = (range: Range) => ({
  startLine: range.start.line + 1,
  startColumn: range.start.character + 1,
  endLine: range.end.line + 1,
  endColumn: range.end.character + 1,
})

const location = (source: string, range: Range, cwd: string | undefined, message?: string): Location => ({
  physicalLocation: { artifactLocation: { uri: sourceUri(source, cwd) }, region: region(range) },
  ...(message === undefined ? {} : { message: { text: message } }),
})

const relatedLocations = (result: LintResult, cwd: string | undefined): Location[] => {
  const related: RelatedLocation[] = [...(result.from === undefined ? [] : [result.from]), ...(result.related ?? [])]
  return related.flatMap((place) =>
    place.source === undefined ? [] : [location(place.source, place.range, cwd, place.message)],
  )
}

/** The results of one tool (undefined: the native engine). */
interface ToolRun {
  readonly tool: string | undefined
  readonly results: LintResult[]
}

const toolRuns = (results: readonly LintResult[]): ToolRun[] => {
  const runs = new Map<string | undefined, ToolRun>()
  for (const result of results) {
    const run = runs.get(result.tool)
    if (run === undefined) runs.set(result.tool, { tool: result.tool, results: [result] })
    else run.results.push(result)
  }
  const native = runs.get(undefined) ?? { tool: undefined, results: [] }
  const external = [...runs.values()].filter((run) => run.tool !== undefined)
  return external.length > 0 && native.results.length === 0 ? external : [native, ...external]
}

/** The rule names of a run: those the options describe in their order, then the others in order of appearance. */
const runRuleNames = (run: ToolRun, options: FormatOptions): string[] => {
  const used = new Set(run.results.map((result) => result.code))
  const described = (options.rules ?? []).filter((rule) => rule.tool === run.tool && used.has(rule.name))
  return [...new Set([...described.map((rule) => rule.name), ...used])]
}

/** The driver of a run: the native engine's name, version and information URI, or the external tool's name. */
const driverOf = (run: ToolRun, options: FormatOptions) => {
  if (run.tool !== undefined) return { name: run.tool, rules: [] }
  return {
    name: NATIVE_TOOL,
    ...(options.toolVersion === undefined ? {} : { version: options.toolVersion }),
    ...(options.toolInformationUri === undefined ? {} : { informationUri: options.toolInformationUri }),
    rules: [],
  }
}

/** A rule of a run: its description (the name when there is none) and its documentation link. */
const ruleOf = (run: ToolRun, name: string, rules: RuleIndex): SarifRuleBuilder => {
  const meta = rules.get(run.tool, name)
  const helpUri =
    RuleIndex.ruleLink(meta) ??
    run.results.find((result) => result.code === name && result.documentationUrl !== undefined)?.documentationUrl
  return new (sarifBuilders().SarifRuleBuilder)({
    id: name,
    shortDescription: { text: meta?.description || name },
    ...(helpUri === undefined ? {} : { helpUri }),
  })
}

const resultOf = (result: LintResult, cwd: string | undefined): SarifResultBuilder => {
  const related = relatedLocations(result, cwd)
  return new (sarifBuilders().SarifResultBuilder)({
    level: LEVELS[result.severity],
    message: { text: result.message },
    ruleId: result.code,
    ...(result.source === undefined ? {} : { locations: [location(result.source, result.range, cwd)] }),
    ...(related.length === 0 ? {} : { relatedLocations: related }),
  })
}

const buildRun = (run: ToolRun, options: FormatOptions, rules: RuleIndex): SarifRunBuilder => {
  const builder = new (sarifBuilders().SarifRunBuilder)({
    tool: { driver: driverOf(run, options) },
    columnKind: "utf16CodeUnits",
  })
  for (const name of runRuleNames(run, options)) builder.addRule(ruleOf(run, name, rules))
  for (const result of run.results) builder.addResult(resultOf(result, options.cwd))
  return builder
}

export const sarif = (results: readonly LintResult[], options: FormatOptions): string => {
  const rules = ruleIndex(options)
  const log = new (sarifBuilders().SarifBuilder)({ $schema: SCHEMA, version: "2.1.0", runs: [] })
  for (const run of toolRuns(results)) log.addRun(buildRun(run, options, rules))
  return `${log.buildSarifJsonString({ indent: true })}\n`
}
