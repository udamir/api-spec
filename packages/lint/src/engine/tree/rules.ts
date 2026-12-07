// Tree rules as the compiler holds them: the IR (`TreeRule`, built from a `defineRule` definition by `treeRule`), the
// per-program record of a rule (`RuleRt`) and a visitor bound to its rule (`Bound`), which is what a state runs.

import {
  SEVERITY,
  type NodeFilter,
  type Options,
  type RuleDefinition,
  type TreeRule,
  type Visitor,
} from "../../core/index.ts"

/** A rule in one program: its IR, its index (rule order) and the kind ids of its `once` set. */
export interface RuleRt {
  readonly ir: TreeRule
  readonly def: RuleDefinition
  readonly index: number
  /** Kind targets of the rule (format kinds and labels). */
  readonly targets: ReadonlySet<string>
  /** Kind ids a value already visited with makes the rule skip it (`once`); undefined with `once: false`. */
  readonly once: Uint8Array | undefined
}

/** The kind of call a bound visitor makes. */
export type CallKind = "visit" | "ref" | "leave"

/** A visitor bound to its rule: what a state runs at a node. */
export interface Bound {
  readonly rule: RuleRt
  readonly visit: Visitor
  /** A kind target (filtered by `once`), not a path target. */
  readonly byKind: boolean
  readonly when: NodeFilter | undefined
  /** Path targets: only nodes of these kinds or labels. */
  readonly kinds: ReadonlySet<string> | undefined
  readonly call: CallKind
  /**
   * The filter's answer depends only on the node's value (a converted Spectral filter, `stableFilter`): a recording
   * below a followed target keeps its outcome, so a replay does not run it again.
   */
  readonly stable: boolean
}

const STABLE = new WeakSet<object>()

/** Marks a node filter whose answer depends only on the node's value (not on its key, place or rule state). */
export const stableFilter = <F extends object>(filter: F): F => {
  STABLE.add(filter)
  return filter
}

/** True for a node filter marked with `stableFilter`, or none. */
export const isStable = (filter: object | undefined): boolean => filter === undefined || STABLE.has(filter)

const NO_OPTIONS: Options = {}

/** The IR of an authored tree rule (its ruleset fields: name, severity, documentation, defaults). */
export const treeRule = (rule: RuleDefinition): TreeRule => ({
  type: "tree",
  name: rule.id,
  description: rule.description ?? null,
  message: null,
  severity: SEVERITY[rule.severity],
  recommended: true,
  formats: null,
  documentationUrl: rule.documentationUrl ?? null,
  ...(rule.locations === undefined ? {} : { locations: rule.locations }),
  rule,
  options: rule.options?.defaults ?? NO_OPTIONS,
  families: rule.families ?? null,
  versions: rule.versions ?? null,
})

type Kinds = NonNullable<RuleDefinition["kinds"]>

/** `kinds` as a list of kinds (one visitor, the rule's `visit`), not a visitor per kind. */
const isList = (kinds: Kinds): kinds is readonly string[] => Array.isArray(kinds)

/** The kind targets of a rule and the visitor of each. */
export const kindTargets = (rule: RuleDefinition): readonly (readonly [string, Visitor])[] => {
  const kinds = rule.kinds
  if (kinds === undefined) return []
  if (isList(kinds)) {
    const visit = rule.visit
    return visit === undefined ? [] : kinds.map((kind): [string, Visitor] => [kind, visit])
  }
  return Object.entries<Visitor>(kinds)
}

/** The kind names a rule targets. */
export const targetNames = (rule: RuleDefinition): ReadonlySet<string> => {
  const kinds = rule.kinds
  if (kinds === undefined) return new Set()
  return new Set(isList(kinds) ? kinds : Object.keys(kinds))
}

/** True when the rule applies to a tree's family and version. */
export const applies = (ir: TreeRule, family: string, version: string): boolean =>
  (ir.families === null || ir.families.includes(family)) && (ir.versions === null || ir.versions.includes(version))
