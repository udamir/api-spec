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
  type RuleBase,
  type RuleLocations,
  type Segment,
  type SeverityOrOff,
} from "@api-spec/lint-core"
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
import { renderError, renderTemplate, type MessageVars } from "./template.ts"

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

/**
 * The message without the template variables: the rule's message or description, or the report's, when what is
 * rendered has no placeholder but `{{error}}`, the report's message (Spectral renders the report's message even where
 * the rule's description replaces it; rendering has no effects). Undefined when a template needs the variables.
 */
const plainMessage = (rule: RuleBase, raw: RawResult): string | undefined => {
  const error = raw.message.includes("{{") ? undefined : raw.message
  if (rule.message === null) return rule.description ?? error
  if (!rule.message.includes("{{")) return rule.message
  return error === undefined ? undefined : renderError(rule.message, error)
}

const messageOf = (rule: RuleBase, raw: RawResult, located: Located): string => {
  const plain = plainMessage(rule, raw)
  if (plain !== undefined) return plain.trim()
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

/**
 * The severity of a result: the rule's with the location overrides, or the one the report forces (Redocly's
 * `forceSeverity`) unless an override turns the rule off.
 */
const resultSeverity = (raw: RawResult, path: JsonPath, source: string | undefined, env: ReportEnv): SeverityOrOff => {
  const severity = source === undefined ? raw.rule.severity : severityAt(raw.rule, source, path, env.overrides)
  return severity === -1 ? -1 : (raw.extras?.severity ?? severity)
}

type Built = { -readonly [K in keyof LintResult]: LintResult[K] }

/** `from` and `related` when the rule keeps related locations (F6), and the report's `suggest`. */
const addExtras = (result: Built, raw: RawResult, extras: RawExtras, env: ReportEnv): void => {
  const locations = raw.rule.locations ?? env.locations
  if (locations?.related === true) {
    const { from, related } = relatedOf(extras, raw.tree, env, locations)
    if (from !== undefined) result.from = from
    if (related !== undefined) result.related = related
  }
  if (extras.suggest.length > 0) result.suggest = extras.suggest
}

/**
 * The members after the range, in the order Spectral's results have them: `onKey`, the report's documentation URL
 * else the rule's, `from`, `related`, `suggest`, and the canonical id of a catalog rule reported under another id.
 * Assigned in place: no object per member.
 */
const addFields = (result: Built, raw: RawResult, onKey: boolean, env: ReportEnv): void => {
  const { rule, extras } = raw
  if (onKey) result.onKey = true
  const url = extras?.documentationUrl ?? rule.documentationUrl
  if (url !== null) result.documentationUrl = url
  if (extras !== undefined) addExtras(result, raw, extras, env)
  if (rule.canonical !== undefined && rule.canonical !== result.code) result.canonical = rule.canonical
}

/** A report on the key, when the rule keeps key ranges (F2): its range is the key's. */
const onKeyOf = (raw: RawResult, locations: RuleLocations | undefined): boolean =>
  raw.extras?.onKey === true && locations?.keys === true

const ruleResult = (
  raw: RawResult,
  located: Located,
  location: Location | undefined,
  env: ReportEnv,
): LintResult | undefined => {
  const { rule } = raw
  const source = sourceOf(located, location)
  const severity = resultSeverity(raw, located.path, source, env)
  if (severity === -1) return undefined
  const locations = rule.locations ?? env.locations
  const code = rule.code ?? rule.name
  const message = messageOf(rule, raw, located)
  const path = resultPath(located, locations)
  const onKey = onKeyOf(raw, locations)
  const range = onKey ? keyRange(located, location) : (location?.range ?? EMPTY_RANGE)
  const result: Built =
    source === undefined ? { code, message, path, severity, range } : { code, message, path, severity, source, range }
  addFields(result, raw, onKey, env)
  return result
}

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
