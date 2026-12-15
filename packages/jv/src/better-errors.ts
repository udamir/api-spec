// Reproduces the error grouping and wording of @stoplight/better-ajv-errors 1.0.3, written from its observed output
// and the tests: Ajv errors are grouped in a tree by instance path, redundant groups are dropped (an `anyOf` level that
// has deeper errors, enum-only levels that have siblings), the rest are worded per keyword, and an `enum` error gets
// the closest allowed string as a suggestion (Levenshtein distance). Runs only for invalid values.

import { getProp, isObjectLike, itemAt, unescapePointerToken, type Segment } from "./base.ts"
import type { AjvError } from "./types.ts"

/**
 * One result of `betterAjvErrors`: a group of Ajv errors at one place of the value, worded as
 * `@stoplight/better-ajv-errors` 1.0.3 words it (the form Spectral's `schema` function reads its messages from).
 */
export interface BetterError {
  /**
   * The message: a subject (`"name" property`, from the instance path or the last segment of `propertyPath`, else
   * the value's type, `Value` for a `type` error) followed by Ajv's message with `NOT` lowered and single quotes made
   * double. An `enum` group lists every allowed value, an extra member reads `Property "name" is not expected to be
   * here`, and an ajv-errors `errorMessage` is kept as written.
   */
  readonly error: string
  /** The instance path of the group's errors, as Ajv gives it (a JSON pointer relative to the validated value). */
  readonly path: string
  /**
   * Only for an `enum` group whose value is a string: `Did you mean "<value>"?`, naming the only allowed value or the
   * allowed string closest to the actual one when it is close enough.
   */
  readonly suggestion?: string
}

/** The levels of an instance path: a property, optionally with one array index (`/items/0`). */
const LEVEL = /\/[\w$-]+(\/\d+)?/g

/** One level of the tree: the errors at it and the deeper levels, both in the order they first appear. */
class Level {
  errors: AjvError[] = []
  readonly below = new Map<string, Level>()
}

/** The levels of an error's instance path; `null` for a path without one (such an error is left out). */
const levelsOf = (instancePath: string): readonly string[] | null =>
  instancePath === "" ? [""] : instancePath.match(LEVEL)

const buildTree = (errors: readonly AjvError[]): Level => {
  const root = new Level()
  for (const error of errors) {
    const levels = levelsOf(error.instancePath)
    if (levels === null) continue
    let level = root
    for (const name of levels) {
      let next = level.below.get(name)
      if (next === undefined) {
        next = new Level()
        level.below.set(name, next)
      }
      level = next
    }
    level.errors.push(error)
  }
  return root
}

const isEnumOnly = (level: Level): boolean =>
  level.errors.length > 0 && level.errors.every((error) => error.keyword === "enum")

/**
 * Drops redundant groups below `parent`: the errors of an `anyOf` level with deeper levels, and an enum-only level
 * (with everything below it) while its parent has other levels. Levels are visited in order, so of several enum-only
 * siblings the last one stays.
 */
const prune = (parent: Level): void => {
  for (const [name, level] of parent.below) {
    if (level.below.size > 0 && level.errors.some((error) => error.keyword === "anyOf")) level.errors = []
    if (isEnumOnly(level)) {
      if (parent.below.size > 1) parent.below.delete(name)
    } else prune(level)
  }
}

/** Turns `row`, the previous row of the distance table, into row `i`, the one of code unit `code`. */
const nextRow = (row: number[], code: number, b: string, i: number): void => {
  let diagonal = itemAt(row, 0)
  row[0] = i
  for (let j = 1; j <= b.length; j++) {
    const above = itemAt(row, j)
    row[j] = Math.min(above + 1, itemAt(row, j - 1) + 1, diagonal + (code === b.charCodeAt(j - 1) ? 0 : 1))
    diagonal = above
  }
}

/** The Levenshtein distance of two strings, by UTF-16 code unit (Wagner-Fischer, one row). */
export const leven = (a: string, b: string): number => {
  if (a === b) return 0
  const row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) nextRow(row, a.charCodeAt(i - 1), b, i)
  return itemAt(row, b.length)
}

/** The value at an instance path inside `target`, read through objects and arrays only. */
export const valueAt = (target: unknown, instancePath: string): unknown => {
  if (instancePath === "") return target
  let value = target
  for (const token of instancePath.split("/").slice(1)) {
    if (!isObjectLike(value)) return undefined
    value = getProp(value, unescapePointerToken(token))
  }
  return value
}

/** How a message names the value: `"name" property` after the last path segment, else `null`. */
const propertyOf = (instancePath: string, propertyPath: readonly Segment[]): string | null => {
  if (instancePath !== "") return `"${instancePath.slice(instancePath.lastIndexOf("/") + 1)}" property`
  const last = propertyPath.at(-1)
  return last === undefined ? null : `"${String(last)}" property`
}

/** `Object`, `String`, `Undefined`, …: the capitalized `typeof` of the value. */
const typeName = (value: unknown): string => {
  const type = typeof value
  return type.charAt(0).toUpperCase() + type.slice(1)
}

/** Ajv's message with `NOT` lowered and single quotes made double. */
const softened = (message: string): string => message.replace(/NOT/g, "not").replace(/'/g, '"')

const wordError = (error: AjvError, propertyPath: readonly Segment[], target: unknown): BetterError => {
  const { keyword, instancePath, message } = error
  const property = propertyOf(instancePath, propertyPath)
  if (keyword === "additionalProperties")
    return {
      error: `Property "${String(error.params["additionalProperty"])}" is not expected to be here`,
      path: instancePath,
    }
  if (keyword === "errorMessage") return { error: message, path: instancePath }
  if (keyword === "type") return { error: `${property ?? "Value"} type ${message}`, path: instancePath }
  const subject = property ?? typeName(valueAt(target, instancePath))
  return { error: `${subject} ${softened(message)}`, path: instancePath }
}

/** The allowed values of enum errors, in order, each once (`SameValueZero`). */
export const allowedValues = (errors: readonly AjvError[]): unknown[] => {
  const values: unknown[] = []
  for (const error of errors) {
    const allowed = error.params["allowedValues"]
    for (const value of Array.isArray(allowed) ? allowed : [allowed]) if (!values.includes(value)) values.push(value)
  }
  return values
}

/** The allowed string to suggest for `actual`: the only allowed value, or the closest one if close enough. */
export const closest = (actual: unknown, allowed: readonly unknown[]): string | undefined => {
  if (typeof actual !== "string") return undefined
  if (allowed.length === 1) {
    const only = allowed[0]
    return typeof only === "string" ? only : undefined
  }
  let best: string | undefined
  let bestDistance = Infinity
  for (const value of allowed) {
    if (typeof value !== "string") continue
    const distance = leven(actual, value)
    if (distance < bestDistance) {
      best = value
      bestDistance = distance
    }
  }
  return best !== undefined && bestDistance < best.length ? best : undefined
}

/** An allowed value in the list: a string in double quotes as it is, anything else as JSON. */
const listedValue = (value: unknown): string =>
  typeof value === "string" ? `"${value}"` : (JSON.stringify(value) ?? "")

/** One error for the enum errors of a level: the first one's message with every allowed value listed. */
const wordEnums = (errors: readonly AjvError[], propertyPath: readonly Segment[], target: unknown): BetterError => {
  const { instancePath, message } = itemAt(errors, 0)
  const actual = valueAt(target, instancePath)
  const allowed = allowedValues(errors)
  const listed = allowed.map(listedValue).join(", ")
  const subject = propertyOf(instancePath, propertyPath) ?? typeName(actual)
  const text = `${subject} ${message}: ${listed}`
  const suggestion = closest(actual, allowed)
  return suggestion === undefined
    ? { error: text, path: instancePath }
    : { error: text, path: instancePath, suggestion: `Did you mean "${suggestion}"?` }
}

/** The errors of one result: one error, or (`enumOnly`) every `enum` error of a level. */
export interface ErrorGroup {
  readonly errors: readonly AjvError[]
  readonly enumOnly: boolean
}

const collect = (level: Level, out: ErrorGroup[]): void => {
  for (const below of level.below.values()) {
    if (isEnumOnly(below)) {
      out.push({ errors: below.errors, enumOnly: true })
      continue
    }
    for (const error of below.errors) out.push({ errors: [error], enumOnly: false })
    collect(below, out)
  }
}

/** better-ajv-errors' selection: the errors grouped in a tree by instance path, pruned, in tree order. */
export const groupErrors = (errors: readonly AjvError[]): ErrorGroup[] => {
  if (errors.length === 0) return []
  const root = buildTree(errors)
  prune(root)
  const out: ErrorGroup[] = []
  collect(root, out)
  return out
}

/** better-ajv-errors' wording of one group of errors of `target`, which sits at `propertyPath` in the document. */
export const wordGroup = (group: ErrorGroup, propertyPath: readonly Segment[], target: unknown): BetterError =>
  group.enumOnly
    ? wordEnums(group.errors, propertyPath, target)
    : wordError(itemAt(group.errors, 0), propertyPath, target)

/** better-ajv-errors' results for Ajv errors of `targetValue`, which sits at `propertyPath` in the document. */
export const betterAjvErrors = (
  errors: readonly AjvError[],
  propertyPath: readonly Segment[],
  targetValue: unknown,
): BetterError[] => groupErrors(errors).map((group) => wordGroup(group, propertyPath, targetValue))
