// What rules report during a run, before the results pipeline: raw results with the tree their path belongs to, and
// rule errors (a rule that throws gives one `rule-error` result).

import type { FileLocation, JsonPath, Range, RuleBase, Suggestion, SeverityNumber } from "../core/index.ts"

/** The tree a raw path belongs to: the bundle, or the resolved tree. */
export type Tree = "model-raw" | "model-resolved"

/** A place a native rule reported: a path of the result's tree, or a place in a file of the bundle. */
export interface RawPlace {
  readonly path: JsonPath
  readonly location: FileLocation | undefined
  readonly onKey: boolean
  readonly message: string | undefined
}

/** What a native report adds to its path: a place in a file, the key, related places and its own details. */
export interface RawExtras {
  readonly location: FileLocation | undefined
  readonly onKey: boolean
  readonly from: RawPlace | undefined
  readonly related: readonly RawPlace[]
  /** Values the problem's value may have been meant as; empty when the report has none. */
  readonly suggest: readonly Suggestion[]
  /** The severity the report sets; undefined: the rule's. */
  readonly severity: SeverityNumber | undefined
  /** The report's documentation URL; undefined: the rule's. */
  readonly documentationUrl: string | undefined
  /** The range in the document's text the report names (`Report.range`); absent: where the path is written. */
  readonly range?: Range
}

export interface RawResult {
  readonly rule: RuleBase
  readonly path: JsonPath
  readonly message: string
  readonly tree: Tree
  /** A `rule-error`: the message is final, the severity is error. */
  readonly error: boolean
  /** Places beyond the path; only native reports that name some have them. */
  readonly extras: RawExtras | undefined
}

export class Sink {
  readonly results: RawResult[] = []
  readonly #failed = new Set<string>()

  /** A result with places beyond its path (native reports). */
  push(result: RawResult): void {
    this.results.push(result)
  }

  /** Reports the first failure of a rule; later failures of the same rule are not repeated. */
  fail(rule: RuleBase, tree: Tree, path: JsonPath, message: string): void {
    if (this.#failed.has(rule.name)) return
    this.#failed.add(rule.name)
    this.results.push({ rule, path, message: `Rule "${rule.name}": ${message}`, tree, error: true, extras: undefined })
  }
}
