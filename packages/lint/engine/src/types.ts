// Public contracts of the engine. Types only.

import type {
  ExactSuppression,
  JsonPath,
  LintResult,
  Location,
  ParsedDocument,
  ReadFile,
  RuleLocations,
  SuppressionDirective,
} from "@aspec/lint-core"

/** Options of one lint run. */
export interface LintOptions {
  /** Spectral's `ignoreUnknownFormat`: no `unrecognized-format` result when no format matches. */
  readonly ignoreUnknownFormat?: boolean
  /** Model options for native rules. */
  readonly model?: { readonly tagServices?: boolean; readonly summaryFallback?: boolean }
  /** Replay `given` matches below subtrees shared in the resolved tree instead of walking them again (default true). */
  readonly replay?: boolean
  /** Checked between stages: an aborted run rejects with `AspecLintError("aborted")`. With a signal the run yields there. */
  readonly signal?: AbortSignal
  /** Counters of the run, filled in when given. */
  readonly stats?: LintStats
  /**
   * Location conventions of rules without their own `locations` (a profile for the whole run): missing members kept
   * in result paths, key ranges, related locations (design 13 F1, F2, F6). Default: Spectral's.
   */
  readonly locations?: RuleLocations
  /**
   * `"spectral"` (default): Spectral's `invalid-ref` diagnostics, one per distinct message (D-20). `"none"`: no
   * reference diagnostics; a rule reports unresolved references per site (`NativeRuleContext.unresolvedReferences`,
   * design 13 F7) with its own severity.
   */
  readonly referenceDiagnostics?: "spectral" | "none"
  /** Exact-pointer suppressions (ignore files; design 13 F8), applied to rule results and diagnostics. */
  readonly suppressions?: readonly ExactSuppression[]
  /**
   * The documents the host loaded for an Arazzo entry's source descriptions, by `url` as written (the data, references
   * resolved): what native rules read through `NativeRuleContext.sourceDocument`. Absent: no source is loaded.
   */
  readonly sourceDocuments?: ReadonlyMap<string, unknown>
  /**
   * The engine of native rules (design chapter 16 §16.6.1): `"auto"` (default) routes per rule: on the tree engine's
   * walk (a rule's tree-rule port, else its v1 `check` through the v1 adapter), except rules whose `route` is
   * `"model"`, which keep the model crawl (crawled only when such a rule is active); `"model"` crawls the model with
   * every rule's v1 `check` (the escape hatch); `"tree"` runs every rule on the tree engine, and the Spectral rules
   * whose every `given` is certified on the tree route (design chapter 16 §16.6.1); the other choices run Spectral rules
   * on the fallback route (the query automaton, measured faster for them); `"fallback"` routes native rules as `"auto"`.
   */
  readonly engine?: "model" | "tree" | "auto" | "fallback"
}

/** Counters of one run (not part of the results, so the output stays deterministic). */
export interface LintStats {
  /** Nodes visited by the `given` walks. */
  visited: number
  /** Matches replayed below shared subtrees instead of walked. */
  replayed: number
  /** Rule function calls. */
  calls: number
  /** Function calls answered from the memo. */
  memoHits: number
  /** Model nodes visited by kind subscriptions. */
  modelNodes: number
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
  /** Location of the key of the member at `path` (key ranges, design 13 F2); without it reports on keys use `locate`. */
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
