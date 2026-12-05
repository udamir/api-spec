// The `given` expressions of a Spectral ruleset's rules, certified for the tree route as the engine certifies them at
// run time (`@aspec/lint-query` `certify`, design chapter 16 §16.6.2) but for every document a rule can run on: the
// runner group of a document (the `given`s of every active rule of the same tree that applies to its formats) decides
// nimma's traversal zones, so an expression is certified only when it is in every group it can be part of.

import type { AliasPick, Format, GivenTarget, SpectralRule } from "@aspec/lint-core"
import { detectFormats } from "@aspec/lint-model"
import { certify, QueryPlan, validateJsonPath, type Certified } from "@aspec/lint-query"

type Formats = ReadonlySet<Format> | null

/** Documents of every format a rule can be written for, and none (a document of no known format). */
const SAMPLES: readonly unknown[] = [
  { swagger: "2.0" },
  ...["3.0.0", "3.1.0", "3.2.0"].map((openapi) => ({ openapi })),
  ...["2.0.0", "2.1.0", "2.2.0", "2.3.0", "2.4.0", "2.5.0", "2.6.0", "3.0.0", "3.1.0"].map((asyncapi) => ({
    asyncapi,
  })),
  ...["1.0.0", "1.1.0"].map((arazzo) => ({ arazzo })),
]

/** The format sets a document can be detected with (`null`: no format). */
export const FORMAT_SETS: readonly Formats[] = [...SAMPLES.map((sample) => detectFormats(sample)), null]

const matchesFormat = (ruleFormats: readonly Format[] | null, formats: Formats): boolean =>
  ruleFormats === null || (formats !== null && ruleFormats.some((format) => formats.has(format)))

const picked = (pick: AliasPick, formats: Formats): boolean =>
  formats !== null &&
  pick.targets.findLastIndex((target) => target.some((format) => formats.has(format))) === pick.index

const applies = (target: GivenTarget, formats: Formats): boolean =>
  matchesFormat(target.formats, formats) && (target.picks ?? []).every((pick) => picked(pick, formats))

/** Spectral's `getGivenForFormats`. */
const givenFor = (rule: SpectralRule, formats: Formats): readonly string[] =>
  rule.given.flatMap((target) => (applies(target, formats) ? target.expressions : []))

/** A rule's expressions certified in every group, or why one is not. */
export type Certification =
  | { readonly certified: readonly (readonly [string, Certified])[] }
  | { readonly reason: string }

const groupOf = (rules: readonly SpectralRule[], formats: Formats, resolved: boolean): string[] => {
  const expressions = new Set<string>()
  for (const rule of rules)
    if (rule.resolved === resolved && matchesFormat(rule.formats, formats))
      for (const expression of givenFor(rule, formats))
        if (validateJsonPath(expression) === null) expressions.add(expression)
  return [...expressions]
}

/** The certification of each expression of each group: expression → certified steps or the reason. */
const certifyGroup = (expressions: readonly string[]): Map<string, Certified | string> => {
  const plan = new QueryPlan(expressions)
  const out = new Map<string, Certified | string>()
  expressions.forEach((expression, i) => {
    const lowered = plan.expressions[i]
    /* v8 ignore next -- the plan lowers every expression it was given */
    if (lowered === undefined) return
    out.set(expression, certify(lowered, plan.covers(lowered)))
  })
  return out
}

const shapeOf = (rule: SpectralRule): string | undefined => {
  if (rule.given.some((target) => target.picks !== undefined && target.picks.length > 0))
    return "a scoped alias picks its expressions by format"
  if (rule.given.some((target) => target.formats !== null)) return "an alias gives other expressions per format"
  const invalid = rule.given.flatMap((target) => target.expressions).find((e) => validateJsonPath(e) !== null)
  return invalid === undefined ? undefined : `${invalid}: not a valid expression`
}

/** Certifies the `given`s of a ruleset's rules (the active Spectral rules, which form the runner groups). */
export const certifyRules = (rules: readonly SpectralRule[]): ((rule: SpectralRule) => Certification) => {
  const groups = new Map<string, Map<string, Certified | string>>()
  const group = (formats: Formats, resolved: boolean): Map<string, Certified | string> => {
    const key = `${resolved ? "r" : "u"}${formats === null ? "" : [...formats].map((f) => f.displayName).join(",")}`
    let found = groups.get(key)
    if (found === undefined) groups.set(key, (found = certifyGroup(groupOf(rules, formats, resolved))))
    return found
  }
  return (rule) => {
    const shape = shapeOf(rule)
    if (shape !== undefined) return { reason: shape }
    const expressions = rule.given.flatMap((target) => target.expressions)
    const certified: [string, Certified][] = []
    for (const expression of expressions) {
      let result: Certified | string | undefined
      for (const formats of FORMAT_SETS.filter((set) => matchesFormat(rule.formats, set))) {
        const found = group(formats, rule.resolved).get(expression)
        if (typeof found === "string") return { reason: `${expression}: ${found}` }
        result ??= found
      }
      /* v8 ignore next -- every rule applies to some format set */
      if (result === undefined || typeof result === "string") return { reason: `${expression}: no document runs it` }
      certified.push([expression, result])
    }
    return { certified }
  }
}
