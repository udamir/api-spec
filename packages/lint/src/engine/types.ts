// Public contracts of the engine. Types only.

import type {
  AbortSignalLike,
  ExactSuppression,
  JsonPath,
  LintResult,
  Location,
  ParsedDocument,
  ReadFile,
  SuppressionDirective,
} from "../core/index.ts"

/** Options of one lint run. */
export interface LintOptions {
  /** No `unrecognized-format` result when no format of the ruleset matches the document. */
  readonly ignoreUnknownFormat?: boolean
  /** Model options for native rules. */
  readonly model?: { readonly tagServices?: boolean; readonly summaryFallback?: boolean }
  /** Replay recorded calls below a followed `$ref` target visited again instead of walking it again (default true). */
  readonly replay?: boolean
  /** Checked between stages: an aborted run rejects with `AspecLintError("aborted")`. With a signal the run yields there. */
  readonly signal?: AbortSignalLike
  /** Counters of the run, filled in when given. */
  readonly stats?: LintStats
  /** Exact-pointer suppressions (ignore files), applied to rule results and diagnostics. */
  readonly suppressions?: readonly ExactSuppression[]
  /**
   * The documents the host loaded for an Arazzo entry's source descriptions, by `url` as written (the data, references
   * resolved): what native rules read through `NativeRuleContext.sourceDocument`. Absent: no source is loaded.
   */
  readonly sourceDocuments?: ReadonlyMap<string, unknown>
  /**
   * How native rules run on the tree engine. `"auto"` (default) runs each rule as its tree rule, else its v1 `check`
   * through the v1 adapter, and the rules of the document route (`route: "document"`) as their v1 form in a walk pruned
   * to their kinds; `"tree"` runs every rule in the walk of the whole tree; `"fallback"` is `"auto"`.
   */
  readonly engine?: "tree" | "auto" | "fallback"
}

/** Counters of one run (not part of the results, so the output stays deterministic). */
export interface LintStats {
  /** Nodes visited by the walks. */
  visited: number
  /** Calls replayed below shared subtrees instead of walked. */
  replayed: number
  /** Rule function calls. */
  calls: number
  /** Function calls answered from the memo. */
  memoHits: number
  /** True when the resolved tree was built. */
  resolved: boolean
  /** Results removed by `LintOptions.suppressions`, one per distinct result (set when suppressions are given). */
  suppressed?: number
  /**
   * The entries of `LintOptions.suppressions` that removed at least one result, in the order of first use (set when
   * suppressions are given): an ignore file's entries missing here suppressed nothing in this document.
   */
  usedSuppressions?: readonly ExactSuppression[]
}

/** A document a host has already parsed (and bundled): what `lintDocument` lints. */
export interface DocumentInput {
  readonly data: unknown
  readonly source?: string | null
  /** Location of the node at `path` (with `closest`, of its deepest existing ancestor); without it ranges are 0:0. */
  readonly locate?: (path: JsonPath, closest: boolean) => Location | undefined
  /** Location of the key of the member at `path` (key ranges); without it reports on keys use `locate`. */
  readonly locateKey?: (path: JsonPath, closest: boolean) => Location | undefined
  /** Parser diagnostics the host wants reported (duplicate keys, syntax errors). */
  readonly diagnostics?: readonly LintResult[]
  readonly keyOrder?: (path: JsonPath) => readonly string[] | undefined
  readonly directives?: readonly SuppressionDirective[]
}

/** `lintDocument` options: the run's, plus how references to other files are read (default: not at all). */
export interface DocumentOptions extends LintOptions {
  readonly readFile?: ReadFile
  readonly parse?: (text: string, uri: string) => ParsedDocument
  readonly root?: string
  readonly allowRemote?: readonly string[]
}
