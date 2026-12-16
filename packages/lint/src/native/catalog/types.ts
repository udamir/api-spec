// The native rule contract: what a format author writes for each rule of the native catalog (one `NativeRuleSpec` per
// rule, collected by the format folder's `index.ts`), and what the registry, the presets and the rule pages read of it.
// Types only.

import type { Family, Options, RuleDefinition } from "../../core/index.ts"

/** What a rule checks: a requirement of the specification, references, documentation, names, API design, security. */
export type NativeCategory = "spec" | "refs" | "docs" | "naming" | "design" | "security"

/** An opt-in pack: its rules run only in the pack's own preset, never in `recommended` or `all`. */
export type NativePack = "security"

/** The type of an option value: `string-list` is an array of strings. */
export type OptionType = "boolean" | "string" | "number" | "integer" | "string-list"

/** A value an option can have. */
export type OptionValue = boolean | string | number | readonly string[]

/** One option of a rule: its type, its default, one line saying what it changes, and its allowed values. */
export interface OptionDeclaration {
  readonly type: OptionType
  /** The value without configuration (a boolean option defaults to `false`: name it so that `false` is natural). */
  readonly default: OptionValue
  /** One line: what the option changes. */
  readonly summary: string
  /** The allowed values of a `string` option, or of the items of a `string-list` option (absent: any string). */
  readonly values?: readonly string[]
}

/** The options of a rule by name (camelCase). */
export type OptionDeclarations = Readonly<Record<string, OptionDeclaration>>

/**
 * The tree rule of a spec without the members the spec itself gives: the id, severity, families, versions, summary and
 * option defaults come from the `NativeRuleSpec`, so a rule states each once.
 */
export type NativeRuleBody<S = unknown, O extends Options = Options> = Omit<
  RuleDefinition<S, O>,
  "id" | "severity" | "description" | "documentationUrl" | "families" | "versions" | "options"
>

/** A document the rule page shows and the example check runs: one that the rule reports, or one it accepts. */
export interface RuleExample {
  /** `invalid`: the rule reports at least one result on the document; `valid`: none. */
  readonly kind: "invalid" | "valid"
  /** The document's text (JSON or YAML; GraphQL SDL for `graphapi`, a `.proto` file for `protoapi`). */
  readonly document: string
  /** The API type of the document (default: the spec's first family). */
  readonly family?: Family
  /** The rule's options for this example (default: the declared defaults). */
  readonly options?: Options
  /** `invalid` only: the exact messages the rule reports, in result order (absent: not checked). */
  readonly messages?: readonly string[]
}

/** A rule of the native catalog. */
export interface NativeRuleSpec<S = unknown, O extends Options = Options> {
  /** kebab-case `<subject>-<predicate>`; one id may have several specs only with disjoint families. */
  readonly id: string
  readonly category: NativeCategory
  /** The API types the rule runs on (`openapi`, `asyncapi`, `arazzo`, `graphapi`, `protoapi`). */
  readonly families: readonly Family[]
  /** Catalog versions the rule runs on (`oas2`, `oas3_0`, …, `async2`, `async3`); absent: every version of the families. */
  readonly versions?: readonly string[]
  /** Part of the `recommended` preset (ignored for a rule of a pack). */
  readonly recommended: boolean
  /** The opt-in pack the rule belongs to. */
  readonly pack?: NativePack
  /** One line: what the rule checks. */
  readonly summary: string
  /** The rule's options: names, types, defaults. */
  readonly options?: OptionDeclarations
  /** The tree rule (`defineRule`'s API without the members above); its messages are native only. */
  readonly rule: NativeRuleBody<S, O>
  /** Documents for the rule page and the example check: at least one `invalid` and one `valid`. */
  readonly examples: readonly RuleExample[]
  /**
   * Loads what the rule needs before it runs (a document schema): the engine awaits the promise before the native rules
   * of a document the rule runs on; undefined once loaded.
   */
  readonly load?: () => Promise<void> | undefined
  /**
   * The rule reports every reference the bundle could not resolve, at the site that names it: while it runs, the engine
   * leaves out its own diagnostic of unresolved references, so each one is reported once.
   */
  readonly reportsUnresolvedReferences?: boolean
}
