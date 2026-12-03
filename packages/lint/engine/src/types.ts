// Public contracts of the engine. Types only.

import type { JsonPath, LintResult, Location, ParsedDocument, ReadFile, SuppressionDirective } from "@fast-lint/core"

/** Options of one lint run. */
export interface LintOptions {
  /** Spectral's `ignoreUnknownFormat`: no `unrecognized-format` result when no format matches. */
  readonly ignoreUnknownFormat?: boolean
  /** Model options for native rules. */
  readonly model?: { readonly tagServices?: boolean; readonly summaryFallback?: boolean }
  /** Replay `given` matches below subtrees shared in the resolved tree instead of walking them again (default true). */
  readonly replay?: boolean
  /** Checked between stages: an aborted run rejects with `FastLintError("aborted")`. With a signal the run yields there. */
  readonly signal?: AbortSignal
  /** Counters of the run, filled in when given. */
  readonly stats?: LintStats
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
}

/** A document a host has already parsed (and bundled): what `lintDocument` lints. */
export interface DocumentInput {
  readonly data: unknown
  readonly source?: string | null
  /** Location of the node at `path` (with `closest`, of its deepest existing ancestor); without it ranges are 0:0. */
  readonly locate?: (path: JsonPath, closest: boolean) => Location | undefined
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
