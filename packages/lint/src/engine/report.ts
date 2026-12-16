// A raw result of a rule as a lint result: its place (`places.ts`), its severity (the report's or the rule's, changed
// by the location overrides of its source; -1 drops it), its message, and what the report adds (key ranges and related
// places when the rule's `locations` keep them, suggestions, a documentation URL, the canonical id).
//
// Messages: a rule without a `message` template gives the report's message as it is. A rule with one (declarative
// rules) fills it with `{error}` (the report's message, its own placeholders filled first), `{property}` (the name of
// the result's member in quotes, `The document` at the root), `{value}` (the value there, quoted), `{path}` (the
// result's pointer, `#/…`) and `{description}` (the rule's).

import {
  getPath,
  isPathPrefix,
  quote,
  toFragmentPointer,
  type JsonPath,
  type LintResult,
  type LocationOverride,
  type RelatedLocation,
  type RuleBase,
  type RuleLocations,
  type SeverityNumber,
  type SeverityOrOff,
} from "../core/index.ts"
import { overrideSeverity } from "./override.ts"
import { locateInFile, locateInTree, relatedOf, type Located, type PlaceEnv } from "./places.ts"
import type { RawResult } from "./sink.ts"
import { fillTemplate } from "./template.ts"

export interface ReportEnv extends PlaceEnv {
  readonly overrides: readonly LocationOverride[]
}

/** A mapped result and whether it is written in the entry document (where inline suppressions apply). */
export interface Mapped {
  readonly result: LintResult
  readonly inEntry: boolean
}

const NO_LOCATIONS: RuleLocations = {}

/** The deepest location override of the result's source and path that names the rule (the later one on ties). */
const overridden = (
  overrides: readonly LocationOverride[],
  rule: RuleBase,
  source: string | null,
  path: JsonPath,
): SeverityOrOff | undefined => {
  let severity: SeverityOrOff | undefined
  let depth = -1
  for (const override of overrides) {
    if (source === null || override.source !== source || override.path.length < depth) continue
    if (!isPathPrefix(override.path, path)) continue
    const set = overrideSeverity(override.rules, rule)
    if (set === undefined) continue
    severity = set
    depth = override.path.length
  }
  return severity
}

/**
 * The severity of a result: an override that turns the rule off at the place drops it; else the report's own severity,
 * the override's, or the rule's (off when the rule is disabled and runs only for the overrides of other places).
 */
export const severityAt = (
  rule: RuleBase,
  forced: SeverityNumber | undefined,
  overrides: readonly LocationOverride[],
  located: Located,
): SeverityOrOff => {
  const override = overridden(overrides, rule, located.source, located.path)
  if (override === -1) return -1
  if (forced !== undefined) return forced
  if (override !== undefined) return override
  return rule.enabled === false ? -1 : rule.severity
}

/** The placeholders of a rule's message template at a place. */
const placeholders = (rule: RuleBase, located: Located, env: ReportEnv): Record<string, string | undefined> => {
  const { path } = located
  const last = path.at(-1)
  const document = env.bySource().get(located.source)
  const value = document === undefined ? undefined : getPath(document.data, path)
  return {
    property: last === undefined ? "The document" : JSON.stringify(String(last)),
    value: value === undefined ? undefined : quote(value),
    path: toFragmentPointer(path),
    description: rule.description ?? undefined,
  }
}

const messageOf = (raw: RawResult, located: Located, env: ReportEnv): string => {
  const rule = raw.rule
  if (raw.error || rule.message === null) return raw.message
  const values = placeholders(rule, located, env)
  return fillTemplate(rule.message, { ...values, error: fillTemplate(raw.message, values) })
}

const relatedPlaces = (raw: RawResult, env: ReportEnv, locations: RuleLocations): Partial<LintResult> => {
  const extras = raw.extras
  if (extras === undefined || locations.related !== true) return {}
  const keys = locations.keys === true
  const from = extras.from === undefined ? undefined : relatedOf(env, raw.tree, extras.from, keys)
  const related: RelatedLocation[] = extras.related.map((place) => relatedOf(env, raw.tree, place, keys))
  return { ...(from === undefined ? {} : { from }), ...(related.length === 0 ? {} : { related }) }
}

/** Where a raw result is: the file location its report names, or its path of the walked data. */
const placeOf = (raw: RawResult, env: ReportEnv, onKey: boolean): Located => {
  const location = raw.extras?.location
  return location === undefined ? locateInTree(env, raw.tree, raw.path, onKey) : locateInFile(env, location, onKey)
}

/** The place, range and key flag of a result. */
const placeFields = (
  located: Located,
  range: LintResult["range"] | undefined,
): Pick<LintResult, "path" | "range" | "source" | "onKey"> => ({
  path: located.path,
  ...(located.source === null ? {} : { source: located.source }),
  range: range ?? located.range,
  ...(located.onKey && range === undefined ? { onKey: true } : {}),
})

/** What a rule's report adds: the documentation URL, related places, suggestions, the canonical id. */
const reportFields = (raw: RawResult, env: ReportEnv, code: string, locations: RuleLocations): Partial<LintResult> => {
  const { rule, extras } = raw
  const documentationUrl = extras?.documentationUrl ?? rule.documentationUrl ?? undefined
  const suggest = extras?.suggest
  return {
    ...(documentationUrl === undefined ? {} : { documentationUrl }),
    ...relatedPlaces(raw, env, locations),
    ...(suggest === undefined || suggest.length === 0 ? {} : { suggest }),
    ...(rule.canonical === undefined || rule.canonical === code ? {} : { canonical: rule.canonical }),
  }
}

/** The lint result of a raw result; undefined when its severity drops it. */
export const toResult = (raw: RawResult, env: ReportEnv): Mapped | undefined => {
  const { rule, extras } = raw
  const locations = rule.locations ?? NO_LOCATIONS
  const located = placeOf(raw, env, locations.keys === true && extras?.onKey === true)
  if (raw.error) {
    const result: LintResult = {
      code: "rule-error",
      message: raw.message,
      severity: 0,
      ...placeFields(located, extras?.range),
    }
    return { result, inEntry: located.inEntry }
  }
  const severity = severityAt(rule, extras?.severity, env.overrides, located)
  if (severity === -1) return undefined
  const code = rule.code ?? rule.name
  const result: LintResult = {
    code,
    message: messageOf(raw, located, env),
    severity,
    ...placeFields(located, extras?.range),
    ...reportFields(raw, env, code, locations),
  }
  return { result, inEntry: located.inEntry }
}
