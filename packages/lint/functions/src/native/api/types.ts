// Types of the native API rules (C4b): the shared contract of every native group (`../types.ts`) and the rule body
// the builder of `support.ts` turns into an IR rule. Types only.

import type { FormatFamily, JsonPath, ModelNode, NativeRuleContext } from "@aspec/lint-core"

export type { NativeProfile, NativeRuleImplementation, NativeRuleRequest } from "../types.ts"

/** What a rule is made of before the builder adds the IR rule's metadata. */
export interface RuleBody<S = unknown> {
  readonly on: readonly string[]
  /** Default: OpenAPI. */
  readonly families?: readonly FormatFamily[]
  /** Default: the bundle (`raw`), so `$ref`s are reference nodes as in Redocly's walk. */
  readonly needs?: "raw" | "resolved"
  /** The rule reports every unresolved reference per site (the run drops Spectral's `invalid-ref` diagnostics). */
  readonly reportsUnresolvedReferences?: boolean
  create?(): S
  check?(node: ModelNode, context: NativeRuleContext, state: S): void
  finalize?(state: S, context: NativeRuleContext): void
}

/** What a check shared by a v1 rule and its tree port reports to: either rule's context (paths below the node). */
export interface Reports {
  report(report: { readonly message: string; readonly path?: JsonPath; readonly onKey?: boolean }): void
}
