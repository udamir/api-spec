// The `given` targets of a compiled rule. Spectral resolves scoped aliases per document (`getGivenForFormats`): each
// alias picks the last target with a detected format. The IR applies every target whose formats intersect the
// detected ones, so the targets are made exclusive: a target's formats are used as they are when no later target of
// the alias can be detected with them, otherwise a format that tests Spectral's choice itself is generated.

import { itemAt, type Format, type GivenTarget } from "@fast-lint/core"
import {
  aas2,
  aas2_0,
  aas2_1,
  aas2_2,
  aas2_3,
  aas2_4,
  aas2_5,
  aas2_6,
  aas3,
  aas3_0,
  aas3_1,
  jsonSchemaDraft2019_09,
  jsonSchemaDraft2020_12,
  jsonSchemaDraft4,
  jsonSchemaDraft6,
  jsonSchemaDraft7,
  oas3,
  oas3_0,
  oas3_1,
  oas3_2,
} from "@fast-lint/model"
import { resolveAliasBranches, type AliasCondition, type AliasMap } from "./alias.ts"

/** Formats that read one member of the document, with the version prefix they accept. */
const KEYED: ReadonlyMap<Format, readonly [string, string]> = new Map<Format, readonly [string, string]>([
  [oas3, ["openapi", "3"]],
  [oas3_0, ["openapi", "3.0"]],
  [oas3_1, ["openapi", "3.1"]],
  [oas3_2, ["openapi", "3.2"]],
  [aas2, ["asyncapi", "2"]],
  [aas2_0, ["asyncapi", "2.0"]],
  [aas2_1, ["asyncapi", "2.1"]],
  [aas2_2, ["asyncapi", "2.2"]],
  [aas2_3, ["asyncapi", "2.3"]],
  [aas2_4, ["asyncapi", "2.4"]],
  [aas2_5, ["asyncapi", "2.5"]],
  [aas2_6, ["asyncapi", "2.6"]],
  [aas3, ["asyncapi", "3"]],
  [aas3_0, ["asyncapi", "3.0"]],
  [aas3_1, ["asyncapi", "3.1"]],
  [jsonSchemaDraft4, ["$schema", "draft4"]],
  [jsonSchemaDraft6, ["$schema", "draft6"]],
  [jsonSchemaDraft7, ["$schema", "draft7"]],
  [jsonSchemaDraft2019_09, ["$schema", "draft2019-09"]],
  [jsonSchemaDraft2020_12, ["$schema", "draft2020-12"]],
])

/** No document matches both formats (they read the same member and accept disjoint versions). */
const exclusive = (a: Format, b: Format): boolean => {
  const left = KEYED.get(a)
  const right = KEYED.get(b)
  if (left === undefined || right === undefined || left[0] !== right[0]) return false
  return !left[1].startsWith(right[1]) && !right[1].startsWith(left[1])
}

/** The formats of target `index` that the ruleset detects. */
const targetFormats = (condition: AliasCondition, index: number, known: ReadonlySet<Format>): Format[] => {
  const members: ReadonlySet<unknown> = known
  const isKnown = (format: unknown): format is Format => typeof format === "function" && members.has(format)
  return [...itemAt(condition.targets, index).formats].filter(isKnown)
}

/** Spectral's pick of `condition`'s target is decided by its own formats alone. */
const decidedAlone = (condition: AliasCondition, known: ReadonlySet<Format>): boolean => {
  const own = targetFormats(condition, condition.index, known)
  for (let later = condition.index + 1; later < condition.targets.length; later++)
    for (const other of targetFormats(condition, later, known))
      if (own.some((format) => !exclusive(format, other))) return false
  return true
}

/** True when the document matches one of `formats`. */
const matchesAny = (formats: readonly Format[], document: unknown, source: string | null | undefined): boolean =>
  formats.some((format) => format(document, source))

const picked = (
  condition: AliasCondition,
  known: ReadonlySet<Format>,
): ((document: unknown, source?: string | null) => boolean) => {
  const own = targetFormats(condition, condition.index, known)
  const later: Format[] = []
  for (let i = condition.index + 1; i < condition.targets.length; i++) later.push(...targetFormats(condition, i, known))
  return (document, source) => matchesAny(own, document, source) && !matchesAny(later, document, source)
}

/** Generates and remembers the formats that test Spectral's choice of alias targets. */
export class GivenCompiler {
  readonly #known: ReadonlySet<Format>
  readonly #generated = new Map<string, Format>()

  constructor(known: ReadonlySet<Format>) {
    this.#known = known
  }

  /** Formats generated so far, to be added to the ruleset's formats. */
  get generated(): Format[] {
    return [...this.#generated.values()]
  }

  /** The formats under which a branch applies: `null` (always), formats, or `undefined` (never). */
  formatsFor(conditions: readonly AliasCondition[]): readonly Format[] | null | undefined {
    if (conditions.length === 0) return null
    if (this.#known.size === 0) return undefined
    if (conditions.some((condition) => targetFormats(condition, condition.index, this.#known).length === 0))
      return undefined
    const [only] = conditions
    if (only !== undefined && conditions.length === 1 && decidedAlone(only, this.#known))
      return targetFormats(only, only.index, this.#known)
    return [this.#format(conditions)]
  }

  #format(conditions: readonly AliasCondition[]): Format {
    const key = conditions.map((condition) => `${condition.alias}#${condition.index}`).join("&")
    const existing = this.#generated.get(key)
    if (existing !== undefined) return existing
    const tests = conditions.map((condition) => picked(condition, this.#known))
    const format = Object.assign(
      (document: unknown, source?: string | null): boolean => tests.every((test) => test(document, source)),
      { displayName: `scoped alias ${key}` },
    )
    this.#generated.set(key, format)
    return format
  }

  /** The targets of `given` expressions written with the aliases of a ruleset that has scoped aliases. */
  targets(aliases: AliasMap, given: readonly string[]): GivenTarget[] {
    const targets: { formats: readonly Format[] | null; expressions: string[] }[] = []
    for (const expression of given) {
      for (const branch of resolveAliasBranches(aliases, expression)) {
        const formats = this.formatsFor(branch.conditions)
        if (formats === undefined) continue
        const last = targets.at(-1)
        if (last?.formats === formats) last.expressions.push(branch.expression)
        else targets.push({ formats, expressions: [branch.expression] })
      }
    }
    return targets
  }
}
