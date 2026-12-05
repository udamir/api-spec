// The results pipeline for rule output (spectral-core `processTargetResults`): origin mapping (resolved path → written
// node → bundle source map → file), range, message templates, severity with location overrides; the location
// conventions of the rule (design 13 F1, F2, F6; `places.ts`).

import {
  EMPTY_RANGE,
  isPathPrefix,
  itemAt,
  printDotPath,
  type JsonPath,
  type LintResult,
  type Location,
  type LocationOverride,
  type ParsedDocument,
  type Range,
  type RuleBase,
  type RuleLocations,
  type Segment,
  type SeverityOrOff,
} from "@aspec/lint-core"
import {
  keyRange,
  locateInFile,
  locateInTree,
  locationOf,
  relatedOf,
  resultPath,
  sourceOf,
  type Located,
  type PlaceEnv,
} from "./places.ts"
import { overrideSeverity } from "./override.ts"
import { RANGED } from "./prepare.ts"
import { escapedPointer, lodashGet } from "./print.ts"
import type { RawExtras, RawResult } from "./sink.ts"
import { renderTemplate, type MessageVars } from "./template.ts"

export interface ReportEnv extends PlaceEnv {
  readonly overrides: readonly LocationOverride[]
  /** Conventions of rules without their own `locations` (`LintOptions.locations`). */
  readonly locations: RuleLocations | undefined
}

const locate = (raw: RawResult, env: ReportEnv): Located => {
  const location = raw.extras?.location
  return location === undefined ? locateInTree(env, raw.tree, raw.path) : locateInFile(env, location)
}

const propertyOf = ({ path, missingPropertyPath }: Located): Segment => {
  if (missingPropertyPath !== undefined && missingPropertyPath.length > path.length)
    return printDotPath(missingPropertyPath.slice(path.length - 1))
  return path.length > 0 ? itemAt(path, path.length - 1) : ""
}

/** Spectral's `Rule#getSeverityForSource`: the override with the deepest path prefix wins, the last one on ties. */
export const severityAt = (
  rule: RuleBase,
  source: string,
  path: JsonPath,
  overrides: readonly LocationOverride[],
): SeverityOrOff => {
  let severity = rule.severity
  let depth = -1
  for (const override of overrides) {
    if (override.source !== source || override.path.length < depth || !isPathPrefix(override.path, path)) continue
    const value = overrideSeverity(override.rules, rule)
    if (value === undefined) continue
    severity = value
    depth = override.path.length
  }
  return severity
}

const ruleError = (raw: RawResult, located: Located, location: Location | undefined): LintResult => {
  const source = sourceOf(located, location)
  return {
    code: "rule-error",
    message: raw.message,
    path: located.path,
    severity: 0,
    ...(source === undefined ? {} : { source }),
    range: location?.range ?? EMPTY_RANGE,
  }
}

/**
 * A template reads `name`: a `{{name}}` placeholder names it, and a `#{{expression}}` may compute it. Printing the
 * path costs a URI encoding of every segment, which is linear in the key lengths and was paid for every result.
 */
const reads = (template: string | null, name: string): boolean =>
  template !== null && template.includes("{{") && (template.includes(name) || template.includes("#{{"))

const messageOf = (rule: RuleBase, raw: RawResult, located: Located): string => {
  const { document, path } = located
  const wanted = (name: string): boolean => reads(raw.message, name) || reads(rule.message, name)
  const vars: MessageVars = {
    property: propertyOf(located),
    error: raw.message,
    path: wanted("path") ? escapedPointer(path) : "",
    description: rule.description,
    value: !wanted("value") ? undefined : path.length === 0 ? document.data : lodashGet(document.data, path),
  }
  vars.error = renderTemplate(raw.message, vars)
  const message = rule.message === null ? (rule.description ?? vars.error) : renderTemplate(rule.message, vars)
  return message.trim()
}

/** A result with the document its path belongs to (suppressions apply to the entry's paths). */
export interface Mapped {
  readonly result: LintResult
  readonly document: ParsedDocument
}

/** The range and `onKey` of a result: the key's range for a report on the key when the rule keeps key ranges (F2). */
const rangeOf = (
  raw: RawResult,
  located: Located,
  location: Location | undefined,
  locations: RuleLocations | undefined,
): { range: Range; onKey?: true } =>
  raw.extras?.onKey === true && locations?.keys === true
    ? { range: keyRange(located, location), onKey: true }
    : { range: location?.range ?? EMPTY_RANGE }

/**
 * The severity of a result: the rule's with the location overrides, or the one the report forces (Redocly's
 * `forceSeverity`) unless an override turns the rule off.
 */
const resultSeverity = (raw: RawResult, path: JsonPath, source: string | undefined, env: ReportEnv): SeverityOrOff => {
  const severity = source === undefined ? raw.rule.severity : severityAt(raw.rule, source, path, env.overrides)
  return severity === -1 ? -1 : (raw.extras?.severity ?? severity)
}

const ruleResult = (
  raw: RawResult,
  located: Located,
  location: Location | undefined,
  env: ReportEnv,
): LintResult | undefined => {
  const { rule, extras } = raw
  const source = sourceOf(located, location)
  const severity = resultSeverity(raw, located.path, source, env)
  if (severity === -1) return undefined
  const locations = rule.locations ?? env.locations
  return {
    code: rule.code ?? rule.name,
    message: messageOf(rule, raw, located),
    path: resultPath(located, locations),
    severity,
    ...(source === undefined ? {} : { source }),
    ...rangeOf(raw, located, location, locations),
    ...documentationOf(rule, extras),
    ...(extras === undefined || locations?.related !== true ? {} : relatedOf(extras, raw.tree, env, locations)),
    ...ruleFields(rule, extras),
  }
}

/** The report's documentation URL, else the rule's. */
const documentationOf = (rule: RuleBase, extras: RawExtras | undefined): Pick<LintResult, "documentationUrl"> => {
  const url = extras?.documentationUrl ?? rule.documentationUrl
  return url === null ? {} : { documentationUrl: url }
}

/** `suggest` of a report that has some, and the canonical id of a catalog rule reported under another id. */
const ruleFields = (rule: RuleBase, extras: RawExtras | undefined): Pick<LintResult, "suggest" | "canonical"> => ({
  ...(extras === undefined || extras.suggest.length === 0 ? {} : { suggest: extras.suggest }),
  ...(rule.canonical === undefined || rule.canonical === (rule.code ?? rule.name) ? {} : { canonical: rule.canonical }),
})

/** One rule result as Spectral builds it, or undefined when its severity is off. */
export const toResult = (raw: RawResult, env: ReportEnv): Mapped | undefined => {
  const located = locate(raw, env)
  const range = raw.extras?.range
  const written = locationOf(located)
  // a report that names its range (`Report.range`) keeps its path and takes that range in the path's file
  const location = range === undefined ? written : { source: located.document.source, range }
  const result = raw.error ? ruleError(raw, located, location) : ruleResult(raw, located, location, env)
  if (result !== undefined && range !== undefined) RANGED.add(result)
  return result === undefined ? undefined : { result, document: located.document }
}
