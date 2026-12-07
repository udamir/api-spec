// The `given` targets of a compiled rule. Spectral resolves scoped aliases per document (`getGivenForFormats`): each
// alias picks the last target with a detected format. Each expression a `given` stands for becomes a target with the
// alias targets Spectral must pick for it (`GivenTarget.picks`), which the engine checks against the detected formats,
// so the targets of one alias exclude each other.

import { itemAt, type AliasPick, type Format, type GivenTarget } from "@api-spec/lint-core"
import { resolveAliasBranches, type AliasCondition, type AliasMap } from "./alias.ts"

/** The formats of each target of the condition's alias that the ruleset detects. */
const targetFormats = (condition: AliasCondition, known: ReadonlySet<Format>): Format[][] => {
  const members: ReadonlySet<unknown> = known
  const isKnown = (format: unknown): format is Format => typeof format === "function" && members.has(format)
  return condition.targets.map((target) => [...target.formats].filter(isKnown))
}

/** One `given` target in the making: its picks and a key that tells equal picks apart. */
interface Branch {
  readonly key: string
  readonly picks: readonly AliasPick[]
  readonly expressions: string[]
}

/** Compiles `given` expressions written with scoped aliases into targets with Spectral's alias picks. */
export class GivenCompiler {
  readonly #known: ReadonlySet<Format>

  constructor(known: ReadonlySet<Format>) {
    this.#known = known
  }

  /** The alias targets a branch needs Spectral to pick; `undefined` when one can never be picked. */
  picksFor(conditions: readonly AliasCondition[]): readonly AliasPick[] | undefined {
    const picks = conditions.map((condition) => ({
      targets: targetFormats(condition, this.#known),
      index: condition.index,
    }))
    return picks.some((pick) => itemAt(pick.targets, pick.index).length === 0) ? undefined : picks
  }

  /** The targets of `given` expressions written with the aliases of a ruleset that has scoped aliases. */
  targets(aliases: AliasMap, given: readonly string[]): GivenTarget[] {
    const branches: Branch[] = []
    for (const expression of given) {
      for (const branch of resolveAliasBranches(aliases, expression)) {
        const picks = this.picksFor(branch.conditions)
        if (picks === undefined) continue
        const key = branch.conditions.map((condition) => `${condition.alias}#${condition.index}`).join("&")
        const last = branches.at(-1)
        if (last?.key === key) last.expressions.push(branch.expression)
        else branches.push({ key, picks, expressions: [branch.expression] })
      }
    }
    return branches.map(({ picks, expressions }) =>
      picks.length === 0 ? { formats: null, expressions } : { formats: null, expressions, picks },
    )
  }
}
