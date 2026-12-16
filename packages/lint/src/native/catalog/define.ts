// `defineNativeRule`: a rule of the native catalog as its author writes it, and the tree rule the engine runs for it.

import type { Options, RuleDefinition, Severity } from "../../core/index.ts"
import { defaultsOf } from "./options.ts"
import type { NativeRuleSpec } from "./types.ts"

/**
 * A rule of the native catalog: returns the spec as given, typed (state `S` of the rule's `create`, options `O` as the
 * visitors read them). Format folders list their specs in their `index.ts` (`RULES`).
 */
export const defineNativeRule = <S = undefined, O extends Options = Options>(
  spec: NativeRuleSpec<S, O>,
): NativeRuleSpec => spec

/** The severity of a rule in the presets: errors for the specification, references and security, else warnings. */
export const defaultSeverity = (spec: NativeRuleSpec): Severity =>
  spec.category === "spec" || spec.category === "refs" || spec.category === "security" || spec.pack !== undefined
    ? "error"
    : "warn"

/** The tree rule of a spec: its body with the spec's id, severity, families, versions, summary and option defaults. */
export const toRuleDefinition = (spec: NativeRuleSpec, severity: Severity = defaultSeverity(spec)): RuleDefinition => ({
  ...spec.rule,
  id: spec.id,
  severity,
  description: spec.summary,
  families: spec.families,
  ...(spec.versions === undefined ? {} : { versions: spec.versions }),
  options: { defaults: defaultsOf(spec.options) },
})
