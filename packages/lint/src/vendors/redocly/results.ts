// Redocly's problems as the linter's results: the rule id, message and severity, the first location's source and
// pointer, its position from Redocly's own line and column lookup (1-based, converted to the 0-based range), whether it
// points at the key, the suggestions and the `$ref` the node was reached through.

import { fromPointer, getProp, isString, type Range, type RelatedLocation } from "../../core/index.ts"
import type { ToolResult } from "../contract.ts"

/** Redocly's line and column lookup of a location. */
export type LineColOf = (location: unknown) => unknown

const position = (value: unknown): { line: number; character: number } => ({
  line: Math.max(0, Number(getProp(value, "line") ?? 1) - 1),
  character: Math.max(0, Number(getProp(value, "col") ?? 1) - 1),
})

const rangeOf = (lineCol: unknown): Range => {
  const start = position(getProp(lineCol, "start"))
  const end = getProp(lineCol, "end")
  return { start, end: end === undefined ? start : position(end) }
}

const sourceOf = (location: unknown): string | undefined => {
  const ref = getProp(getProp(location, "source"), "absoluteRef")
  return isString(ref) ? ref : undefined
}

const pointerPath = (location: unknown): string[] => {
  const pointer = getProp(location, "pointer")
  return isString(pointer) ? fromPointer(pointer) : []
}

const relatedOf = (location: unknown, lineColOf: LineColOf): RelatedLocation => {
  const source = sourceOf(location)
  return {
    ...(source === undefined ? {} : { source }),
    path: pointerPath(location),
    range: rangeOf(lineColOf(location)),
    ...(getProp(location, "reportOnKey") === true ? { onKey: true } : {}),
  }
}

/** One problem as a result. */
export const redoclyResult = (problem: unknown, lineColOf: LineColOf): ToolResult => {
  const locations = getProp(problem, "location")
  const first: unknown = Array.isArray(locations) ? locations[0] : undefined
  const source = sourceOf(first)
  const suggest = getProp(problem, "suggest")
  const from = getProp(problem, "from")
  return {
    code: String(getProp(problem, "ruleId")),
    message: String(getProp(problem, "message")),
    path: pointerPath(first),
    severity: getProp(problem, "severity") === "error" ? 0 : 1,
    ...(source === undefined ? {} : { source }),
    range: first === undefined ? rangeOf(undefined) : rangeOf(lineColOf(first)),
    ...(getProp(first, "reportOnKey") === true ? { onKey: true } : {}),
    ...(from === undefined ? {} : { from: relatedOf(from, lineColOf) }),
    ...(Array.isArray(suggest) && suggest.length > 0 ? { suggest: suggest.map(String) } : {}),
    tool: "redocly",
  }
}
