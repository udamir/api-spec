// The results pipeline for rule output (spectral-core `processTargetResults`): origin mapping (resolved path → written
// node → bundle source map → file), range, message templates, severity with location overrides.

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
  type Rule,
  type Segment,
  type SeverityOrOff,
} from "@fast-lint/core"
import type { Inventory } from "@fast-lint/resolver"
import { closestPath, decodeSegment, escapedPointer, lodashGet } from "./print.ts"
import type { RawResult } from "./sink.ts"
import { renderTemplate, type MessageVars } from "./template.ts"

export interface ReportEnv {
  /** The entry document: Spectral's unresolved tree and document. */
  readonly entry: ParsedDocument
  readonly inventory: Inventory
  /** The tree resolved rules ran on (Spectral's resolved tree; the entry data when not dereferenced). */
  readonly resolvedTree: () => unknown
  /** False for ProtoAPI, which is never dereferenced: resolved paths map like unresolved ones. */
  readonly dereferenced: boolean
  readonly overrides: readonly LocationOverride[]
}

/** Where a raw path is written: Spectral's associated item. */
interface Located {
  readonly document: ParsedDocument
  readonly path: JsonPath
  /** Spectral's `missingPropertyPath`; undefined when there is no associated item. */
  readonly missingPropertyPath: JsonPath | undefined
  /** False when Spectral found no associated item: the result has no source. */
  readonly sourced: boolean
}

const fromInventory = (env: ReportEnv, path: JsonPath, resolved: boolean): Located => {
  const origin = env.inventory.origin(path, resolved)
  if (origin === null)
    return {
      document: env.entry,
      path: closestPath(env.resolvedTree(), path),
      missingPropertyPath: undefined,
      sourced: false,
    }
  const missingPropertyPath = origin.missing.length === 0 ? origin.path : [...origin.path, ...origin.missing]
  return { document: origin.document, path: origin.path, missingPropertyPath, sourced: true }
}

const locate = (raw: RawResult, env: ReportEnv): Located => {
  const path = raw.path.map(decodeSegment)
  if (raw.tree === "unresolved")
    return { document: env.entry, path: closestPath(env.entry.data, path), missingPropertyPath: path, sourced: true }
  return fromInventory(env, path, raw.tree === "model-raw" ? false : env.dereferenced)
}

/**
 * The node's location. Spectral asks for the closest range, which only its `Json` parser honours (adapters README
 * "closest"). A document can span files (a ProtoAPI module), so the source is the location's.
 */
const locationOf = (located: Located): Location | undefined => {
  const { document, path } = located
  return document.locate(path, document.parser !== "yaml")
}

/** The result's source: none without an associated item (Spectral), else the file the node is written in. */
const sourceOf = (located: Located, location: Location | undefined): string | undefined =>
  located.sourced ? ((location === undefined ? located.document.source : location.source) ?? undefined) : undefined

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
    const value = Object.hasOwn(override.rules, rule.name) ? override.rules[rule.name] : undefined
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

const ruleResult = (
  raw: RawResult,
  located: Located,
  location: Location | undefined,
  env: ReportEnv,
): LintResult | undefined => {
  const { rule } = raw
  const source = sourceOf(located, location)
  const severity = source === undefined ? rule.severity : severityAt(rule, source, located.path, env.overrides)
  if (severity === -1) return undefined
  return {
    code: rule.name,
    message: messageOf(rule, raw, located),
    path: located.path,
    severity,
    ...(source === undefined ? {} : { source }),
    range: location?.range ?? EMPTY_RANGE,
    ...(rule.documentationUrl === null ? {} : { documentationUrl: rule.documentationUrl }),
  }
}

/** One rule result as Spectral builds it, or undefined when its severity is off. */
export const toResult = (raw: RawResult, env: ReportEnv): Mapped | undefined => {
  const located = locate(raw, env)
  const location = locationOf(located)
  const result = raw.error ? ruleError(raw, located, location) : ruleResult(raw, located, location, env)
  return result === undefined ? undefined : { result, document: located.document }
}
