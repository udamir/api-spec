// Assertions over places of the document (design chapter 16 §16.4.6): `definedAt` (the subject's value, or each item,
// occurs among the values at a path pattern elsewhere in the document: a collector that reports after the walk) and
// `count` (the number of places a relative path pattern matches below the subject).

import { isObjectLike, isPlainObject } from "../../core/index.ts"
import { notDefined, quote } from "../../native/catalog/messages.ts"
import { fail, itemsOf, subjectName } from "./messages.ts"
import { matchPattern, parsePattern } from "./patterns.ts"
import type { Assertion, DefinedAt, Failure, RunState } from "./types.ts"

const definedEntry = (state: RunState, id: number, entry: () => DefinedAt): DefinedAt => {
  const table = state.defined
  /* v8 ignore next -- rules with `definedAt` create their state with a `defined` table */
  if (table === undefined) throw new Error("definedAt needs a rule state with a defined table")
  let found = table.get(id)
  if (found === undefined) table.set(id, (found = entry()))
  return found
}

/**
 * `definedAt: <pattern>`: each primitive value of the subject (or of its items) is recorded; after the walk,
 * `definedFailures` reports those that do not occur at the pattern's places.
 */
export const definedAtAssertion = (text: string, id: number, message: string | undefined): Assertion => {
  const pattern = parsePattern(text)
  const valuesIn = (root: unknown): readonly unknown[] => matchPattern(root, pattern).map((match) => match.value)
  return (subject, env) => {
    const entry = definedEntry(env.state, id, () => ({ text, valuesIn, message, items: [] }))
    for (const item of itemsOf(subject, env))
      if (item.value !== null && !isObjectLike(item.value))
        entry.items.push({ value: item.value, path: [...env.node.path, ...item.path] })
    return []
  }
}

/** The failures of a rule's `definedAt` assertions on a document (absolute paths), in the order values were seen. */
export const definedFailures = (state: RunState, root: unknown): Failure[] => {
  const failures: Failure[] = []
  for (const entry of state.defined?.values() ?? []) {
    const defined = new Set(entry.valuesIn(root).map((value) => JSON.stringify(value)))
    for (const item of entry.items)
      if (!defined.has(JSON.stringify(item.value)))
        failures.push(fail(entry.message ?? notDefined("Value", item.value, quote(entry.text)), item.path))
  }
  return failures
}

/** `count: { path, min, max }`. */
export interface CountOptions {
  readonly path: string
  readonly min?: number
  readonly max?: number
}

const places = (n: number): string => `${String(n)} ${n === 1 ? "place" : "places"}`

/** `count`: the subject has between `min` and `max` places matching `path` (an absent subject has none). */
export const countAssertion = (options: CountOptions): Assertion => {
  const pattern = parsePattern(options.path)
  const { min, max } = options
  const where = quote(options.path)
  return (subject, env) => {
    const count = subject.value === undefined ? 0 : matchPattern(subject.value, pattern).length
    const bound =
      min !== undefined && count < min
        ? `fewer than ${String(min)}`
        : max !== undefined && count > max
          ? `more than ${String(max)}`
          : undefined
    if (bound === undefined) return []
    return [fail(`${subjectName(subject, env)} has ${places(count)} matching ${where}, ${bound}`, subject.path)]
  }
}

/** True for `{ path, min?, max? }` with a string path and non-negative integer bounds, at least one of them. */
export const isCountOptions = (value: unknown): value is CountOptions => {
  if (!isPlainObject(value) || typeof value["path"] !== "string") return false
  const bounds = ["min", "max"].map((key) => value[key])
  const valid = bounds.every((n) => n === undefined || (typeof n === "number" && Number.isInteger(n) && n >= 0))
  const known = Object.keys(value).every((key) => key === "path" || key === "min" || key === "max")
  return valid && known && bounds.some((n) => n !== undefined)
}
