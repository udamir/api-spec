// The rule plan of a ruleset for one set of detected formats (design 02 §2.7 point 1): Spectral's runner groups
// (`given` expressions of resolved and unresolved rules, one query plan each) and the native rules. Cached per ruleset
// and format set.

import type {
  AliasPick,
  Format,
  FormatFamily,
  GivenTarget,
  NativeRule,
  Rule,
  RuleView,
  Ruleset,
  SeverityOrOff,
  SpectralRule,
} from "@api-spec/lint-core"
import { familyOf } from "@api-spec/lint-model"
import { overrideSeverity } from "./override.ts"
import { QueryPlan, validateJsonPath } from "@api-spec/lint-query"

export type Formats = ReadonlySet<Format> | null

/** A Spectral rule as a `given` callback. */
export interface CompatEntry {
  readonly rule: SpectralRule
  readonly view: RuleView
}

/** One of Spectral's runner groups: distinct expressions in first-seen order, the rules of each. */
export class CompatGroup {
  readonly expressions: string[] = []
  readonly handlers: CompatEntry[][] = []
  readonly #index = new Map<string, CompatEntry[]>()
  #plan: QueryPlan | undefined
  /** The expressions nimma's zones are built from: Spectral's whole group (TR-09); undefined: this group's own. */
  readonly #zones: readonly string[] | undefined

  constructor(zones?: readonly string[]) {
    this.#zones = zones
  }

  add(expression: string, entry: CompatEntry): void {
    let entries = this.#index.get(expression)
    if (entries === undefined) {
      this.#index.set(expression, (entries = []))
      this.expressions.push(expression)
      this.handlers.push(entries)
    }
    entries.push(entry)
  }

  get plan(): QueryPlan {
    this.#plan ??= new QueryPlan(this.expressions, this.#zones === undefined ? {} : { zones: this.#zones })
    return this.#plan
  }
}

/** A `given` expression that does not compile: the rule reports a `rule-error` instead of failing the lint. */
export interface InvalidGiven {
  readonly rule: SpectralRule
  readonly expression: string
  readonly reason: string
}

export interface RulePlan {
  readonly family: FormatFamily
  readonly resolved: CompatGroup
  readonly unresolved: CompatGroup
  readonly native: readonly NativeRule[]
  readonly invalid: readonly InvalidGiven[]
  /** Some rule reads the resolved tree. */
  readonly needsResolved: boolean
}

/** Spectral's `Rule#matchesFormat`. */
export const matchesFormat = (ruleFormats: readonly Format[] | null, formats: Formats): boolean => {
  if (ruleFormats === null) return true
  if (formats === null) return false
  return ruleFormats.some((format) => formats.has(format))
}

/**
 * A rule runs when it is enabled and not off (Spectral drops the results of severity -1), or when a location override
 * names it (Spectral enables every rule that has overrides).
 */
export const isActive = (rule: Rule, ruleset: Ruleset): boolean =>
  (rule.enabled !== false && rule.severity !== -1) ||
  ruleset.locationOverrides.some((override) => overrideSeverity(override.rules, rule) !== undefined)

const viewSeverity = (severity: SeverityOrOff): RuleView["severity"] => (severity === -1 ? 1 : severity)

export const ruleView = (rule: Rule, resolved: boolean): RuleView => ({
  name: rule.name,
  description: rule.description,
  message: rule.message,
  severity: viewSeverity(rule.severity),
  resolved,
  formats: rule.formats,
})

/** Spectral's `resolveAliasForFormats`: the last target of a scoped alias with a detected format, else -1. */
const pickedTarget = (pick: AliasPick, formats: Formats): number =>
  formats === null ? -1 : pick.targets.findLastIndex((target) => target.some((format) => formats.has(format)))

const applies = (target: GivenTarget, formats: Formats): boolean =>
  matchesFormat(target.formats, formats) &&
  (target.picks ?? []).every((pick) => pickedTarget(pick, formats) === pick.index)

/** The `given` expressions of a rule for the formats (Spectral's `getGivenForFormats`). */
export const givenFor = (rule: SpectralRule, formats: Formats): string[] =>
  rule.given.flatMap((target) => (applies(target, formats) ? target.expressions : []))

interface Builder {
  readonly resolved: CompatGroup
  readonly unresolved: CompatGroup
  readonly native: NativeRule[]
  readonly invalid: InvalidGiven[]
}

const addCompat = (builder: Builder, rule: SpectralRule, formats: Formats): void => {
  const entry: CompatEntry = { rule, view: ruleView(rule, rule.resolved) }
  const group = rule.resolved ? builder.resolved : builder.unresolved
  for (const expression of givenFor(rule, formats)) {
    const reason = validateJsonPath(expression)
    if (reason === null) group.add(expression, entry)
    else builder.invalid.push({ rule, expression, reason })
  }
}

/** The families whose references are collected, never followed: their documents are never dereferenced. */
export const COLLECTED_REFERENCES: ReadonlySet<FormatFamily> = new Set(["protoapi", "graphapi"])

const nativeApplies = (rule: NativeRule, family: FormatFamily): boolean =>
  rule.families === null || rule.families.includes(family)

const buildPlan = (ruleset: Ruleset, formats: Formats): RulePlan => {
  const family = familyOf(formats ?? new Set())
  const builder: Builder = { resolved: new CompatGroup(), unresolved: new CompatGroup(), native: [], invalid: [] }
  for (const rule of Object.values(ruleset.rules)) {
    if (!isActive(rule, ruleset) || !matchesFormat(rule.formats, formats)) continue
    if (rule.type === "spectral") addCompat(builder, rule, formats)
    else if (nativeApplies(rule, family)) builder.native.push(rule)
  }
  const needsResolved =
    !COLLECTED_REFERENCES.has(family) &&
    (builder.resolved.expressions.length > 0 || builder.native.some((rule) => rule.needs === "resolved"))
  return { family, ...builder, needsResolved }
}

const cache = new WeakMap<Ruleset, Map<string, RulePlan>>()

const formatsKey = (ruleset: Ruleset, formats: Formats): string =>
  formats === null ? "null" : [...formats].map((format) => ruleset.formats.indexOf(format)).join(",")

/** The plan of a ruleset for detected formats, built once per ruleset and format set. */
export const planFor = (ruleset: Ruleset, formats: Formats): RulePlan => {
  let plans = cache.get(ruleset)
  if (plans === undefined) cache.set(ruleset, (plans = new Map<string, RulePlan>()))
  const key = formatsKey(ruleset, formats)
  let plan = plans.get(key)
  if (plan === undefined) plans.set(key, (plan = buildPlan(ruleset, formats)))
  return plan
}
