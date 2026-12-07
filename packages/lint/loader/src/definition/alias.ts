// spectral-core's aliases (`ruleset/alias.ts`): `#Name` at the start of a `given` expression expands to the alias's
// expressions; a scoped alias picks, for the detected formats, the last target whose formats match. Also the
// variant the IR needs: every target of a scoped alias as a branch with the condition under which Spectral picks it.

import { isPlainObject } from "@api-spec/lint-core"

const ALIAS = /^#([A-Za-z0-9_-]+)/

/** An alias target: formats (an array or a set) and expressions. */
export interface AliasTarget {
  readonly formats: Iterable<unknown>
  readonly given: readonly string[]
}

const isTarget = (target: unknown): target is AliasTarget => {
  if (!isPlainObject(target)) return false
  const formats = target["formats"]
  if (!Array.isArray(formats) && !(formats instanceof Set)) return false
  const given = target["given"]
  return Array.isArray(given) && given.every((item) => typeof item === "string")
}

/** spectral-core `isScopedAliasDefinition`. */
export const isScopedAlias = (alias: unknown): alias is { readonly targets: readonly AliasTarget[] } => {
  if (!isPlainObject(alias)) return false
  const targets = alias["targets"]
  return Array.isArray(targets) && targets.every(isTarget)
}

/** spectral-core `isSimpleAliasDefinition`. */
export const isSimpleAlias = (alias: unknown): alias is readonly string[] => Array.isArray(alias)

export type AliasMap = Readonly<Record<string, unknown>> | null

const hasFormat = (target: AliasTarget, formats: ReadonlySet<unknown>): boolean => {
  for (const format of target.formats) if (formats.has(format)) return true
  return false
}

/** spectral-core `resolveAliasForFormats`: the last target with a detected format. */
export const resolveAliasForFormats = (
  targets: readonly AliasTarget[],
  formats: ReadonlySet<unknown> | null,
): readonly string[] | null => {
  if (formats === null || formats.size === 0) return null
  for (let i = targets.length - 1; i >= 0; i--) {
    const target = targets[i]
    if (target !== undefined && hasFormat(target, formats)) return target.given
  }
  return null
}

/** The alias name of an expression starting with `#`; throws as spectral-core does for a malformed one. */
const aliasName = (expression: string): string => {
  const name = ALIAS.exec(expression)?.[1]
  if (name === undefined) throw new TypeError("Alias must match /^#([A-Za-z0-9_-]+)/")
  return name
}

/** The value of alias `name`, read with `in` as spectral-core does; throws for a cycle or a missing alias. */
export const aliasValue = (aliases: AliasMap, name: string, stack: ReadonlySet<string>): unknown => {
  if (stack.has(name)) {
    const names = [...stack, name]
    throw new Error(`Alias "${String(names[0])}" is circular. Resolution stack: ${names.join(" -> ")}`)
  }
  if (aliases === null || !Reflect.has(aliases, name)) throw new ReferenceError(`Alias "${name}" does not exist`)
  return Reflect.get(aliases, name)
}

const resolve = (
  aliases: AliasMap,
  expression: string,
  formats: ReadonlySet<unknown> | null,
  stack: ReadonlySet<string>,
): string[] => {
  if (!expression.startsWith("#")) return [expression]
  const name = aliasName(expression)
  const value = aliasValue(aliases, name, stack)
  const next = new Set([...stack, name])
  let expressions: readonly string[] | null = null
  if (isSimpleAlias(value)) expressions = value
  else if (isScopedAlias(value)) expressions = resolveAliasForFormats(value.targets, formats)
  if (expressions === null) return []
  const rest = expression.slice(name.length + 1)
  return expressions.flatMap((item) => resolve(aliases, item + rest, formats, next))
}

/** spectral-core `resolveAlias`: the expressions `expression` stands for with the detected `formats`. */
export const resolveAlias = (aliases: AliasMap, expression: string, formats: ReadonlySet<unknown> | null): string[] =>
  resolve(aliases, expression, formats, new Set())

/** Spectral picks target `index` of a scoped alias: one of its formats is detected and none of a later target's. */
export interface AliasCondition {
  readonly alias: string
  readonly index: number
  readonly targets: readonly AliasTarget[]
}

/** An expression with the conditions under which Spectral's `getGivenForFormats` yields it. */
export interface ConditionalExpression {
  readonly conditions: readonly AliasCondition[]
  readonly expression: string
}

interface Branching {
  readonly aliases: AliasMap
  readonly conditions: readonly AliasCondition[]
  readonly stack: ReadonlySet<string>
}

const branches = (expression: string, state: Branching): ConditionalExpression[] => {
  if (!expression.startsWith("#")) return [{ conditions: state.conditions, expression }]
  const name = aliasName(expression)
  const value = aliasValue(state.aliases, name, state.stack)
  const rest = expression.slice(name.length + 1)
  const next = (item: string, conditions: readonly AliasCondition[]): ConditionalExpression[] =>
    branches(item + rest, { ...state, conditions, stack: new Set([...state.stack, name]) })
  if (isSimpleAlias(value)) return value.flatMap((item) => next(item, state.conditions))
  if (!isScopedAlias(value)) return []
  return value.targets.flatMap((target, index) =>
    target.given.flatMap((item) => next(item, [...state.conditions, { alias: name, index, targets: value.targets }])),
  )
}

/** Every expression `expression` can stand for, each with the alias targets Spectral must pick for it. */
export const resolveAliasBranches = (aliases: AliasMap, expression: string): ConditionalExpression[] =>
  branches(expression, { aliases, conditions: [], stack: new Set() })
