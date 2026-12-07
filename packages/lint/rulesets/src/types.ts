// Public types of @api-spec/lint-rulesets: rule definitions as Spectral writes them, and the built-in rulesets. Types only.

import type { Format, Ruleset, SeverityOrOff } from "@api-spec/lint-core"

/** Spectral's severity names, or a severity value. */
export type SeverityDefinition = "error" | "warn" | "info" | "hint" | "off" | SeverityOrOff

/** One `then` clause, the function named as in the function registry (`builtinFunctions`). */
export interface ThenDefinition {
  readonly field?: string
  readonly function: string
  readonly functionOptions?: unknown
}

/** A rule as Spectral's ruleset definitions write it (`given` may name aliases: `#OperationObject.responses`). */
export interface RuleDefinition {
  readonly description?: string
  readonly message?: string
  /** Spectral's default when absent: warn. */
  readonly severity?: SeverityDefinition
  /** Spectral's default when absent: true. */
  readonly recommended?: boolean
  /** Absent: the ruleset's formats. */
  readonly formats?: readonly Format[]
  readonly given: string | readonly string[]
  /** Spectral's default when absent: true. */
  readonly resolved?: boolean
  /** Absent: the ruleset's `documentationUrl` with `#<rule name>`. */
  readonly documentationUrl?: string
  readonly then: ThenDefinition | readonly ThenDefinition[]
}

export type RuleDefinitions = Readonly<Record<string, RuleDefinition>>

/** One target of a scoped alias: `given` applies when one of `formats` is detected (the last matching target wins). */
export interface AliasTarget {
  readonly formats: readonly Format[]
  readonly given: readonly string[]
}

/** A Spectral alias: a list of expressions, or targets per format (a scoped alias). */
export type AliasDefinition = readonly string[] | { readonly targets: readonly AliasTarget[] }

/** A ruleset as Spectral's definitions write it, with functions named instead of imported. */
export interface RulesetDefinition {
  readonly documentationUrl?: string
  readonly formats: readonly Format[]
  readonly aliases?: Readonly<Record<string, AliasDefinition>>
  readonly rules: RuleDefinitions
}

/**
 * A built-in ruleset: the compiled IR of `@api-spec/lint-core` (`Ruleset`, what the engine runs) plus what the IR does not
 * carry and a loader needs to extend it as Spectral does: the name, the ruleset's `documentationUrl`, its `aliases`
 * (available to rulesets that extend it) and, for the Spectral rulesets, its source `definition`.
 */
export interface BuiltinRuleset extends Ruleset {
  readonly name: string
  readonly documentationUrl: string | null
  readonly aliases: Readonly<Record<string, AliasDefinition>>
  /** The Spectral-style definition the ruleset was compiled from (absent for `aspec:protoapi`). */
  readonly definition?: RulesetDefinition
  /**
   * What compiling a catalog preset could not do as asked (absent when nothing): rules a compat mode has no
   * implementation for (they keep the preset's own), cells no implementation covers.
   */
  readonly notes?: readonly string[]
}
