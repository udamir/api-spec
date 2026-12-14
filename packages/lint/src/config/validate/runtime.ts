// spectral-core's runtime checks of the ruleset schema (`x-spectral-runtime`): a rule function must be a function
// whose `validator` accepts the options, and an alias in a `given` must resolve (validators/function.ts, alias.ts).

import { isPlainObject } from "../../core/index.ts"
import { resolveAlias, type AliasMap } from "../definition/alias.ts"
import { RulesetValidationError, wrapErrors } from "../errors.ts"
import { items, members } from "../values.ts"

/** Ajv's instance path as spectral-core splits it (`toParsedPath`): the pointer tokens, still escaped. */
export const toParsedPath = (instancePath: string): string[] => instancePath.slice(1).split("/")

/** spectral-core `validateFunction`. */
export const functionErrors = (fn: unknown, options: unknown, instancePath: string): RulesetValidationError[] => {
  const path = toParsedPath(instancePath)
  if (typeof fn !== "function")
    return [new RulesetValidationError("undefined-function", "Function is not defined", [...path, "function"])]
  if (!("validator" in fn)) return []
  try {
    const validator: unknown = fn.validator
    if (typeof validator !== "function") throw new TypeError("fn.validator.bind is not a function")
    Reflect.apply(validator, fn, [options])
    return []
  } catch (error) {
    return wrapErrors(error, path)
  }
}

/**
 * The value at a path of keys, inherited members included, `undefined` below `null` and `undefined` (spectral-core
 * reads it with lodash's `get`).
 */
const deepGet = (value: unknown, keys: readonly string[]): unknown => {
  let current = value
  for (const key of keys) {
    current = Reflect.get(Object(current), key)
  }
  return current
}

const aliasesOf = (value: unknown): Readonly<Record<string, unknown>> | null => {
  if (!isPlainObject(value)) return null
  const aliases = value["aliases"]
  return isPlainObject(aliases) ? aliases : null
}

/** spectral-core `getOverrides`: the aliases of override `key`. */
const overrideAliases = (overrides: unknown, key: string | undefined): Readonly<Record<string, unknown>> | null =>
  aliasesOf(items(overrides)[Number(key)])

/** spectral-core `getExtended`: the aliases visible to a path inside `extends`. */
const extendedAliases = (extended: unknown, path: readonly string[]): AliasMap => {
  const item: unknown = Array.isArray(extended) ? extended[Number(path[1])] : undefined
  const tuple = Array.isArray(item)
  const actual: unknown = tuple ? item[0] : item
  return nestedAliases(actual, path, tuple ? 3 : 2)
}

/** The aliases of an extended ruleset, or of its override or nested extension the path enters. */
const nestedAliases = (actual: unknown, path: readonly string[], at: number): AliasMap => {
  const aliases = aliasesOf(actual)
  if (path.length < at + 2 || !isPlainObject(actual)) return aliases
  if (path[at] === "overrides") return { ...aliases, ...overrideAliases(actual["overrides"], path[at + 1]) }
  const nested = actual["extends"]
  if (path[at] === "extends" && Array.isArray(nested)) return extendedAliases(nested, path.slice(at)) ?? aliases
  return aliases
}

/** spectral-core `getResolvedAliases`. */
const resolvedAliases = (path: readonly string[], root: unknown): AliasMap => {
  const ruleset = members(root)
  if (path[0] === "extends") return extendedAliases(ruleset["extends"], path)
  if (path[0] === "overrides") {
    const own: unknown = ruleset["aliases"]
    return { ...(isPlainObject(own) ? own : {}), ...overrideAliases(ruleset["overrides"], path[1]) }
  }
  const aliases: unknown = ruleset["aliases"]
  return isPlainObject(aliases) ? aliases : null
}

/** spectral-core `validateAlias`: the alias of a `given` expression resolves for the rule's formats. */
export const aliasErrors = (root: unknown, alias: string, instancePath: string): RulesetValidationError[] => {
  const path = toParsedPath(instancePath)
  try {
    const formats = deepGet(root, [...path.slice(0, path.indexOf("rules") + 2), "formats"])
    resolveAlias(resolvedAliases(path, root), alias, Array.isArray(formats) ? new Set<unknown>(formats) : null)
    return []
  } catch (error) {
    if (error instanceof ReferenceError) return [new RulesetValidationError("undefined-alias", error.message, path)]
    return wrapErrors(error, path)
  }
}
