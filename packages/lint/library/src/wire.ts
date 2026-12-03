// Values that cross a boundary fast-lint does not control the other side of: result cache entries read from disk and
// messages between the main thread and the lint workers. Each is checked against the exact shape it was written in;
// anything else (a corrupt or foreign entry, an unexpected message) is rejected, never cast.

import { getProp, isObject, isString, type JsonObject } from "@fast-lint/core"
import type { LintInput, LintOptions, Result, RuleInfo } from "./types.ts"

const RESULT_KEYS = new Set(["code", "message", "path", "severity", "source", "range", "documentationUrl", "pointer"])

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

/** True for a result as `lint` returns it, with no member besides its own. */
const isResult = (value: unknown): value is Result =>
  isObject(value) &&
  Object.keys(value).every((key) => RESULT_KEYS.has(key)) &&
  hasResultMembers(value) &&
  Array.isArray(value["path"]) &&
  value["path"].every(isSegment) &&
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
    ...loaderOf(value["loader"]),
  }
}
