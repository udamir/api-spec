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
  type Rule,
  type RuleLocations,
  type Segment,
  type SeverityOrOff,
} from "@fast-lint/core"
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
import { escapedPointer, lodashGet } from "./print.ts"
import type { RawResult } from "./sink.ts"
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
  rule: Rule,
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

const messageOf = (rule: Rule, raw: RawResult, located: Located): string => {
  const { document, path } = located
  const vars: MessageVars = {
    property: propertyOf(located),
    error: raw.message,
    path: escapedPointer(path),
    description: rule.description,
    value: path.length === 0 ? document.data : lodashGet(document.data, path),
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

const ruleResult = (
  raw: RawResult,
  located: Located,
  location: Location | undefined,
  env: ReportEnv,
): LintResult | undefined => {
  const { rule, extras } = raw
  const source = sourceOf(located, location)
  const severity = source === undefined ? rule.severity : severityAt(rule, source, located.path, env.overrides)
  if (severity === -1) return undefined
  const locations = rule.locations ?? env.locations
  return {
    code: rule.code ?? rule.name,
    message: messageOf(rule, raw, located),
    path: resultPath(located, locations),
    severity,
    ...(source === undefined ? {} : { source }),
    ...rangeOf(raw, located, location, locations),
    ...(rule.documentationUrl === null ? {} : { documentationUrl: rule.documentationUrl }),
    ...(extras === undefined || locations?.related !== true ? {} : relatedOf(extras, raw.tree, env, locations)),
  }
}

/** One rule result as Spectral builds it, or undefined when its severity is off. */
export const toResult = (raw: RawResult, env: ReportEnv): Mapped | undefined => {
  const located = locate(raw, env)
  const location = locationOf(located)
  const result = raw.error ? ruleError(raw, located, location) : ruleResult(raw, located, location, env)
  return result === undefined ? undefined : { result, document: located.document }
}
