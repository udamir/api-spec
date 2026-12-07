// Values that cross a boundary fast-lint does not control the other side of: result cache entries read from disk and
// messages between the main thread and the lint workers. Each is checked against the exact shape it was written in;
// anything else (a corrupt or foreign entry, an unexpected message) is rejected, never cast.

import { getProp, isObject, isString, type JsonObject, type Suggestion } from "@api-spec/lint-core"
import { isCompatMode } from "./compat.ts"
import { isEngine } from "./engine-choice.ts"
import type { RunSuppression } from "./ignore.ts"
import type { LintInput, LintOptions, Result, RuleInfo } from "./types.ts"

const RESULT_KEYS = new Set([
  "code",
  "message",
  "path",
  "severity",
  "source",
  "range",
  "documentationUrl",
  "pointer",
  "onKey",
  "from",
  "related",
  "suggest",
  "canonical",
])

const RELATED_KEYS = new Set(["source", "path", "range", "onKey", "message"])

const isPosition = (value: unknown): boolean =>
  Number.isInteger(getProp(value, "line")) && Number.isInteger(getProp(value, "character"))

const isRange = (value: unknown): boolean => isPosition(getProp(value, "start")) && isPosition(getProp(value, "end"))

const isSegment = (value: unknown): boolean => typeof value === "string" || Number.isInteger(value)

const isOptionalString = (value: unknown): boolean => value === undefined || typeof value === "string"

const isSeverity = (value: unknown): value is 0 | 1 | 2 | 3 => value === 0 || value === 1 || value === 2 || value === 3

const hasResultMembers = (value: JsonObject): boolean =>
  isString(value["code"]) &&
  isString(value["message"]) &&
  isString(value["pointer"]) &&
  isSeverity(value["severity"]) &&
  isOptionalString(value["source"]) &&
  isOptionalString(value["documentationUrl"])

const isPath = (value: unknown): boolean => Array.isArray(value) && value.every(isSegment)

const isOptionalBoolean = (value: unknown): boolean => value === undefined || typeof value === "boolean"

/** A related location (`from`, an item of `related`). */
const isRelated = (value: unknown): boolean =>
  isObject(value) &&
  Object.keys(value).every((key) => RELATED_KEYS.has(key)) &&
  isOptionalString(value["source"]) &&
  isOptionalString(value["message"]) &&
  isOptionalBoolean(value["onKey"]) &&
  isPath(value["path"]) &&
  isRange(value["range"])

/** The members of design 13's location conventions and of the catalog: `onKey`, `from`, `related`, `suggest`, `canonical`. */
const hasExtraMembers = (value: JsonObject): boolean => {
  const { from, related, suggest } = value
  return (
    isOptionalBoolean(value["onKey"]) &&
    isOptionalString(value["canonical"]) &&
    (from === undefined || isRelated(from)) &&
    (related === undefined || (Array.isArray(related) && related.every(isRelated))) &&
    (suggest === undefined || isSuggestionList(suggest))
  )
}

/** True for a result as `lint` returns it, with no member besides its own. */
const isResult = (value: unknown): value is Result =>
  isObject(value) &&
  Object.keys(value).every((key) => RESULT_KEYS.has(key)) &&
  hasResultMembers(value) &&
  hasExtraMembers(value) &&
  isPath(value["path"]) &&
  isRange(value["range"])

/** The results of a cache entry or a worker reply; undefined when any item is not a result. */
export const toResults = (value: unknown): Result[] | undefined =>
  Array.isArray(value) && value.every(isResult) ? value : undefined

const optionalString = (value: JsonObject, key: string): string | undefined => {
  const member = value[key]
  return typeof member === "string" ? member : undefined
}

const toRuleInfo = (value: unknown): RuleInfo | undefined => {
  if (!isObject(value)) return undefined
  const { name, severity, enabled } = value
  if (!isString(name) || !Number.isInteger(severity) || typeof enabled !== "boolean") return undefined
  return {
    name,
    description: optionalString(value, "description"),
    documentationUrl: optionalString(value, "documentationUrl"),
    // checked above
    severity: Number(severity),
    enabled,
  }
}

/** The rule infos of a cache entry or a worker reply, with their absent members restored; undefined when invalid. */
export const toRuleInfos = (value: unknown): RuleInfo[] | undefined => {
  if (!Array.isArray(value)) return undefined
  const infos = value.map(toRuleInfo)
  return infos.every((info) => info !== undefined) ? infos : undefined
}

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isString)

const isSuggestionList = (value: unknown): value is Suggestion[] =>
  Array.isArray(value) &&
  value.every((item: unknown) => item === null || ["string", "number", "boolean"].includes(typeof item))

/** The results of one entry document and the rules of the rulesets that linted it. */
export interface Run {
  readonly results: Result[]
  readonly rules: RuleInfo[]
  /** What the ignore files suppressed (when they have entries to apply). */
  readonly suppression?: RunSuppression
}

/** A run's ignore-file use: absent is none; null when present but invalid. */
const toSuppression = (value: unknown): RunSuppression | undefined | null => {
  if (value === undefined) return undefined
  const used = getProp(value, "used")
  const suppressed = getProp(value, "suppressed")
  return isStringList(used) && Number.isInteger(suppressed) ? { used, suppressed: Number(suppressed) } : null
}

/** A run of a cache entry or a worker reply; undefined when any part is invalid. */
export const toRun = (value: unknown): Run | undefined => {
  const results = toResults(getProp(value, "results"))
  const rules = toRuleInfos(getProp(value, "rules"))
  const suppression = toSuppression(getProp(value, "suppression"))
  if (results === undefined || rules === undefined || suppression === null) return undefined
  return suppression === undefined ? { results, rules } : { results, rules, suppression }
}

/** What a cache entry and a worker reply hold of a run. */
export const runBody = (run: Run): Run => ({
  results: run.results,
  rules: run.rules,
  ...(run.suppression === undefined ? {} : { suppression: run.suppression }),
})

/** An input a worker can lint: a path, `{ file }`, `{ proto }` or `{ text, source }` (a parsed document cannot cross). */
export const toInput = (value: unknown): LintInput | undefined => {
  if (typeof value === "string") return value
  const file = getProp(value, "file")
  if (isString(file)) return { file }
  const proto = getProp(value, "proto")
  if (isStringList(proto)) return { proto }
  const text = getProp(value, "text")
  const source = getProp(value, "source")
  if (isString(text)) return isString(source) ? { text, source } : { text }
  return undefined
}

const ENCODINGS = new Set<string>(["utf8", "utf-8", "ascii", "utf16le", "ucs2", "ucs-2", "base64", "latin1", "binary"])

const isEncoding = (value: unknown): value is BufferEncoding => typeof value === "string" && ENCODINGS.has(value)

const isReferences = (value: unknown): value is "follow" | "ignore" => value === "follow" || value === "ignore"

const pick = <T>(source: JsonObject, key: string, guard: (value: unknown) => value is T): Record<string, T> => {
  const value = source[key]
  return guard(value) ? { [key]: value } : {}
}

const isBoolean = (value: unknown): value is boolean => typeof value === "boolean"

const isRemote = (value: unknown): value is boolean | string[] => isBoolean(value) || isStringList(value)

const loaderOf = (value: unknown): Pick<LintOptions, "loader"> => {
  if (!isObject(value)) return {}
  return { loader: { ...pick(value, "allowRemote", isRemote), ...pick(value, "ignoreRuleProperties", isStringList) } }
}

/** The options a worker lints with: the serializable subset of `LintOptions` the main thread sent. */
export const toOptions = (value: unknown): LintOptions => {
  if (!isObject(value)) return {}
  return {
    ...pick(value, "ruleset", isString),
    ...pick(value, "cwd", isString),
    ...pick(value, "discover", isBoolean),
    ...pick(value, "defaults", isBoolean),
    ...pick(value, "ignoreUnknownFormat", isBoolean),
    ...pick(value, "encoding", isEncoding),
    ...pick(value, "root", isString),
    ...pick(value, "allowRemote", isStringList),
    ...pick(value, "references", isReferences),
    ...pick(value, "cache", isString),
    ...pick(value, "ignoreFiles", isStringList),
    ...pick(value, "applyIgnoreFiles", isBoolean),
    ...pick(value, "compat", isCompatMode),
    ...pick(value, "engine", isEngine),
    ...loaderOf(value["loader"]),
  }
}
