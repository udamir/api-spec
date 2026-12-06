// A port of @stoplight/better-ajv-errors 1.0.3 (Apache-2.0, Atlassian): Ajv errors grouped in a tree by instance
// path, redundant errors filtered (an `anyOf` level with deeper errors, enum-only levels with siblings), worded per
// keyword, with an enum suggestion by Levenshtein distance (leven 3.1.0). Runs only for invalid values.

import { itemAt, unescapePointerToken, type Segment } from "./base.ts"
import type { AjvError } from "./types.ts"

/** One message of better-ajv-errors. */
export interface BetterError {
  /** The message, as better-ajv-errors words it. */
  readonly error: string
  /** The JSON pointer of the offending value (`propertyPath` joined with the error's instance path). */
  readonly path: string
  /** For an `enum` error: the allowed value closest to the actual one (`Did you mean …?`). */
  readonly suggestion?: string
}

class TreeNode {
  readonly children = new Map<string, TreeNode>()
  errors: AjvError[] | null
  constructor(errors: AjvError[] | null) {
    this.errors = errors
  }
}

const JSON_POINTERS = /\/[\w$_-]+(\/\d+)?/g
const QUOTES = /['"]/g
const NOT = /NOT/g
const FIRST_LETTER = /^[a-z]/

const cleanAjvMessage = (word: string): string => word.replace(QUOTES, '"').replace(NOT, "not")
const capitalize = (word: string): string => word.replace(FIRST_LETTER, (c) => c.toUpperCase())

const makeTree = (errors: readonly AjvError[]): TreeNode => {
  const root = new TreeNode(null)
  for (const error of errors) {
    const paths = error.instancePath === "" ? [""] : error.instancePath.match(JSON_POINTERS)
    if (paths === null) continue
    let node = root
    paths.forEach((path, i) => {
      let next = node.children.get(path)
      if (next === undefined) {
        next = new TreeNode([])
        node.children.set(path, next)
      }
      if (i === paths.length - 1) next.errors?.push(error)
      node = next
    })
  }
  return root
}

const errorsOf = (node: TreeNode): readonly AjvError[] => node.errors ?? []

const onlyEnums = (errors: readonly AjvError[]): boolean =>
  errors.length > 0 && errors.every((e) => e.keyword === "enum")

const filterRedundantErrors = (node: TreeNode, parent: TreeNode | null, key: string): void => {
  if (errorsOf(node).some((e) => e.keyword === "anyOf") && node.children.size > 0) node.errors = null
  if (parent !== null && onlyEnums(errorsOf(node)) && parent.children.size > 1) parent.children.delete(key)
  for (const [childKey, child] of node.children) filterRedundantErrors(child, node, childKey)
}

/** The lengths and offset left after trimming the common prefix and suffix of two strings. */
const trim = (left: string, right: string): readonly [number, number, number] => {
  let leftLength = left.length
  let rightLength = right.length
  while (leftLength > 0 && left.charCodeAt(leftLength - 1) === right.charCodeAt(rightLength - 1)) {
    leftLength--
    rightLength--
  }
  let start = 0
  while (start < leftLength && left.charCodeAt(start) === right.charCodeAt(start)) start++
  return [leftLength - start, rightLength - start, start]
}

/** leven 3.1.0: the Levenshtein distance. */
export const leven = (a: string, b: string): number => {
  if (a === b) return 0
  const [left, right] = a.length > b.length ? [b, a] : [a, b]
  const [leftLength, rightLength, start] = trim(left, right)
  if (leftLength === 0) return rightLength
  const row = Array.from({ length: leftLength }, (_, i) => i + 1)
  let result = 0
  for (let j = 0; j < rightLength; j++) {
    const code = right.charCodeAt(start + j)
    let diagonal = j
    result = j + 1
    for (let i = 0; i < leftLength; i++) {
      const substitution = code === left.charCodeAt(start + i) ? diagonal : diagonal + 1
      diagonal = itemAt(row, i)
      result = Math.min(substitution, diagonal + 1, result + 1)
      row[i] = result
    }
  }
  return result
}

interface Context {
  readonly data: unknown
  readonly propertyPath: readonly Segment[]
}

/** jsonpointer 5.0.1 `get` on the target value. */
const valueAt = (data: unknown, path: string): unknown => {
  if (path === "") return data
  let value = data
  const tokens = path.split("/")
  for (let i = 1; i < tokens.length; i++) {
    if (typeof value !== "object" || value === null) return undefined
    value = Reflect.get(value, unescapePointerToken(itemAt(tokens, i)))
  }
  return value
}

const propertyName = (ctx: Context, path: string): Segment | null => {
  const slash = path.lastIndexOf("/")
  if (slash !== -1) return path.slice(slash + 1)
  return ctx.propertyPath.length === 0 ? null : itemAt(ctx.propertyPath, ctx.propertyPath.length - 1)
}

const prettyPropertyName = (ctx: Context, path: string): string => {
  const name = propertyName(ctx, path)
  return name === null ? capitalize(typeof valueAt(ctx.data, path)) : `"${name}" property`
}

const bestMatch = (allowed: readonly unknown[], current: unknown): string | null => {
  if (typeof current !== "string") return null
  const matches = allowed
    .filter((v): v is string => typeof v === "string")
    .map((value) => ({ value, weight: leven(value, current) }))
    .sort((x, y) => (x.weight > y.weight ? 1 : x.weight < y.weight ? -1 : 0))
  const best = matches[0]
  if (best === undefined) return null
  return allowed.length === 1 || best.weight < best.value.length ? best.value : null
}

const printValue = (value: unknown): string =>
  typeof value === "string" ? `"${value}"` : (JSON.stringify(value) ?? "")

const enumError = (error: AjvError, allowed: readonly unknown[], ctx: Context): BetterError => {
  const path = error.instancePath
  const text = `${prettyPropertyName(ctx, path)} ${error.message}: ${allowed.map(printValue).join(", ")}`
  const match = bestMatch(allowed, valueAt(ctx.data, path))
  return match === null ? { error: text, path } : { error: text, path, suggestion: `Did you mean "${match}"?` }
}

const singleError = (e: AjvError, ctx: Context): BetterError => {
  const path = e.instancePath
  if (e.keyword === "additionalProperties")
    return { error: `Property "${String(e.params["additionalProperty"])}" is not expected to be here`, path }
  if (e.keyword === "errorMessage") return { error: e.message, path }
  if (e.keyword !== "type") return { error: `${prettyPropertyName(ctx, path)} ${cleanAjvMessage(e.message)}`, path }
  const name = propertyName(ctx, path)
  return { error: name === null ? `Value type ${e.message}` : `"${name}" property type ${e.message}`, path }
}

const createErrors = (node: TreeNode, ctx: Context, out: BetterError[]): void => {
  const errors = errorsOf(node)
  const first = errors[0]
  if (first !== undefined && onlyEnums(errors)) {
    const allowed = new Set(errors.flatMap((e) => toArray(e.params["allowedValues"])))
    out.push(enumError(first, [...allowed], ctx))
    return
  }
  for (const error of errors) out.push(singleError(error, ctx))
  for (const child of node.children.values()) createErrors(child, ctx, out)
}

const toArray = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [value])

/** `betterAjvErrors(schema, errors, { propertyPath, targetValue })`. */
export const betterAjvErrors = (
  errors: readonly AjvError[],
  propertyPath: readonly Segment[],
  targetValue: unknown,
): BetterError[] => {
  const tree = makeTree(errors)
  filterRedundantErrors(tree, null, "")
  const out: BetterError[] = []
  createErrors(tree, { data: targetValue, propertyPath }, out)
  return out
}
