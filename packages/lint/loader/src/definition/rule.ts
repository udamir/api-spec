// spectral-core's `Rule` (ruleset/rule.ts): the mutable state of one rule while rulesets extend and override each
// other. Rules of a built-in ruleset (already compiled, `@api-spec/lint-rulesets`) enter with their `given` targets.

import {
  isObject,
  isString,
  toSeverity,
  type Format,
  type GivenTarget,
  type NativeRule,
  type Rule,
  type SeverityOrOff,
} from "@api-spec/lint-core"
import { resolveAlias, type AliasMap } from "./alias.ts"

/** What a rule needs from the ruleset that owns it or whose aliases resolve its `given`. */
export interface RuleOwner {
  readonly id: number
  readonly aliases: AliasMap
  readonly hasComplexAliases: boolean
  /** The `formats` of the owner's definition (undefined when it has none). */
  readonly definitionFormats: readonly Format[] | undefined
}

/** One `then` item of a definition. */
export interface ThenItem {
  readonly field?: unknown
  readonly function?: unknown
  readonly functionOptions?: unknown
}

export type ExtendsMode = "off" | "recommended" | "all" | (string & {})

/** spectral-core `getDiagnosticSeverity`, default `warn`. */
export const spectralSeverity = (value: unknown): SeverityOrOff => (value === undefined ? 1 : toSeverity(value))

const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? [...(value as unknown[])] : [value])

/** Definition members that `Object.assign` copies onto a rule (the others are not part of the compiled rule). */
type Assignable = "description" | "message" | "documentationUrl" | "recommended" | "resolved" | "formats"

export class RuleState {
  readonly name: string
  owner: RuleOwner
  aliasSource: RuleOwner
  recommended: boolean
  enabled: boolean
  description: string | null = null
  message: string | null = null
  documentationUrl: string | null = null
  severity: SeverityOrOff = 1
  resolved = true
  formats: readonly Format[] | null = null
  /** The `then` items (spectral-core `Rule#then`). */
  clauses: ThenItem[] = []
  /** Expressions as written (scoped aliases) or resolved (simple aliases only), as spectral-core keeps them. */
  given: string[] = []
  /** The `given` targets of a built-in rule, until a definition sets `given`. */
  targets: readonly GivenTarget[] | undefined
  /** A built-in native rule (kind subscriptions): only its metadata can be changed. */
  native: NativeRule | undefined
  /** Set by a location override of the document's source (Spectral enables such rules). */
  pointerOverridden = false
  /** The result code and canonical id of a built-in catalog rule (D-63), kept when a definition overrides it. */
  code: string | undefined
  canonical: string | undefined

  constructor(name: string, owner: RuleOwner) {
    this.name = name
    this.owner = owner
    this.aliasSource = owner
    this.recommended = true
    this.enabled = true
  }

  /** `new Rule(name, definition, owner)`. */
  static fromDefinition(name: string, definition: object, owner: RuleOwner): RuleState {
    const rule = new RuleState(name, owner)
    rule.recommended = Reflect.get(definition, "recommended") !== false
    rule.enabled = rule.recommended
    rule.description = stringOrNull(Reflect.get(definition, "description"))
    rule.message = stringOrNull(Reflect.get(definition, "message"))
    rule.documentationUrl = stringOrNull(Reflect.get(definition, "documentationUrl"))
    rule.severity = spectralSeverity(Reflect.get(definition, "severity"))
    rule.resolved = Reflect.get(definition, "resolved") !== false
    rule.formats = "formats" in definition ? formatList(Reflect.get(definition, "formats")) : null
    rule.setThen(Reflect.get(definition, "then"))
    rule.setGiven(Reflect.get(definition, "given"))
    return rule
  }

  /** A rule of a compiled (built-in) ruleset. */
  static fromCompiled(rule: Rule, owner: RuleOwner): RuleState {
    const state = new RuleState(rule.name, owner)
    state.recommended = rule.recommended
    state.enabled = rule.recommended
    state.description = rule.description
    state.message = rule.message
    state.documentationUrl = rule.documentationUrl
    state.severity = rule.severity
    state.formats = rule.formats
    state.code = rule.code
    state.canonical = rule.canonical
    if (rule.type === "native") state.native = rule
    else {
      state.resolved = rule.resolved
      state.clauses = rule.then.map((then) => ({ ...then }))
      state.targets = rule.given
    }
    return state
  }

  setThen(then: unknown): void {
    // validated: every item is an object
    this.clauses = asArray(then).filter(isObject)
  }

  setGiven(given: unknown): void {
    const expressions = asArray(given).filter(isString)
    this.targets = undefined
    this.given = this.aliasSource.hasComplexAliases
      ? expressions
      : expressions.flatMap((expression) => resolveAlias(this.aliasSource.aliases, expression, null))
  }

  /** `Object.assign(rule, definition, { enabled: true, owner })` of spectral-core's `mergeRule`. */
  assign(definition: object): void {
    for (const key of Object.keys(definition)) this.assignMember(key, Reflect.get(definition, key))
    this.enabled = true
  }

  private assignMember(key: string, value: unknown): void {
    if (key === "severity") this.severity = spectralSeverity(value)
    else if (key === "then") this.setThen(value)
    else if (key === "given") this.setGiven(value)
    else if (isAssignable(key)) this.assignPlain(key, value)
  }

  private assignPlain(key: Assignable, value: unknown): void {
    if (key === "recommended") this.recommended = value !== false
    else if (key === "resolved") this.resolved = value !== false
    else if (key === "formats") this.formats = formatList(value)
    else this[key] = stringOrNull(value)
  }
}

const ASSIGNABLE: ReadonlySet<string> = new Set<Assignable>([
  "description",
  "message",
  "documentationUrl",
  "recommended",
  "resolved",
  "formats",
])

const isAssignable = (key: string): key is Assignable => ASSIGNABLE.has(key)

const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null)

/** The format functions of a `formats` value (an array or a set). */
export const formatList = (value: unknown): Format[] => {
  const items: unknown[] = Array.isArray(value) ? [...(value as unknown[])] : []
  return [...new Set(items.filter((item): item is Format => typeof item === "function"))]
}

/** spectral-core `Rule.isEnabled`. */
export const isEnabled = (rule: RuleState, mode: ExtendsMode): boolean =>
  mode === "all" || (mode === "recommended" && rule.recommended)
