// Spectral's aliases (spectral-core 1.24.1 `ruleset/alias.ts`) and their compilation into the exclusive `given`
// targets of the IR: for every format set a document can have, the targets that apply give the expressions Spectral's
// `Rule#getGivenForFormats` gives for that set.

import { AspecLintError, type Format, type GivenTarget } from "@api-spec/lint-core"
import type { AliasDefinition } from "./types.ts"

export type Aliases = Readonly<Record<string, AliasDefinition>>

const ALIAS = /^#([A-Za-z0-9_-]+)/

const invalid = (message: string): AspecLintError => new AspecLintError("ruleset-invalid", message)

const isSimpleAlias = (value: AliasDefinition): value is readonly string[] => Array.isArray(value)

/** Spectral's `resolveAliasForFormats`: the given of the last target with a detected format; null when none. */
const scopedGiven = (value: AliasDefinition, formats: ReadonlySet<Format> | null): readonly string[] | null => {
  if (isSimpleAlias(value)) return value
  if (formats === null) return null
  return value.targets.findLast((target) => target.formats.some((format) => formats.has(format)))?.given ?? null
}

const resolveIn = (
  aliases: Aliases,
  expression: string,
  formats: ReadonlySet<Format> | null,
  stack: readonly string[],
): string[] => {
  if (!expression.startsWith("#")) return [expression]
  const name = ALIAS.exec(expression)?.[1]
  if (name === undefined) throw invalid("Alias must match /^#([A-Za-z0-9_-]+)/")
  const chain = [...stack, name]
  if (stack.includes(name))
    throw invalid(`Alias "${String(stack[0])}" is circular. Resolution stack: ${chain.join(" -> ")}`)
  const value = Object.hasOwn(aliases, name) ? aliases[name] : undefined
  if (value === undefined) throw invalid(`Alias "${name}" does not exist`)
  const rest = expression.slice(name.length + 1)
  return (scopedGiven(value, formats) ?? []).flatMap((item) => resolveIn(aliases, item + rest, formats, chain))
}

/** Spectral's `resolveAlias`: the expressions of `expression` for the detected formats (null: none detected). */
export const resolveAlias = (aliases: Aliases, expression: string, formats: ReadonlySet<Format> | null): string[] =>
  resolveIn(aliases, expression, formats, [])

/** Every format set a document can be detected with (`@api-spec/lint-model`'s detection), and the empty set. */
export type FormatWorlds = readonly (readonly Format[])[]

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((item, i) => item === b[i])

/** Formats that only worlds containing `expression` have, if every such world has one of them. */
const exclusiveFormats = (
  worlds: FormatWorlds,
  lists: readonly (readonly string[])[],
  expression: string,
): readonly Format[] => {
  const holds = (i: number): boolean => lists[i]?.includes(expression) === true
  const candidates = [...new Set(worlds.flat())]
  const formats = candidates.filter((format) => worlds.every((world, i) => !world.includes(format) || holds(i)))
  const uncovered = worlds.findIndex((world, i) => holds(i) && !world.some((format) => formats.includes(format)))
  if (uncovered >= 0) throw invalid(`The scoped aliases of "${expression}" cannot be told apart by format`)
  return formats
}

const formatsKey = (list: readonly Format[] | null): string =>
  list === null ? "*" : list.map((format) => format.displayName).join()

const appendTarget = (targets: GivenTarget[], formats: readonly Format[] | null, expression: string): void => {
  const index = targets.findIndex((target) => formatsKey(target.formats) === formatsKey(formats))
  const target = targets[index]
  if (target === undefined) targets.push({ formats, expressions: [expression] })
  else targets[index] = { formats, expressions: [...target.expressions, expression] }
}

/**
 * The IR targets of a rule's `given` over the worlds the rule runs in: one target without formats when the
 * expressions do not depend on the formats, else one target per distinct set of formats that selects exactly the
 * worlds where an expression applies (Spectral keeps only the last matching target of a scoped alias, so the targets
 * must be exclusive: the engine applies every target that matches).
 */
export const givenTargets = (aliases: Aliases, given: readonly string[], worlds: FormatWorlds): GivenTarget[] => {
  const lists = worlds.map((world) => given.flatMap((item) => resolveAlias(aliases, item, new Set(world))))
  const first = lists[0] ?? given.flatMap((item) => resolveAlias(aliases, item, null))
  if (lists.every((list) => sameList(list, first))) return [{ formats: null, expressions: first }]
  const targets: GivenTarget[] = []
  for (const expression of new Set(lists.flat())) {
    const everywhere = lists.every((list) => list.includes(expression))
    appendTarget(targets, everywhere ? null : exclusiveFormats(worlds, lists, expression), expression)
  }
  return targets
}
