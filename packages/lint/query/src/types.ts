// Types shared by the modules of the query package. Types only: no runtime code lives in this file.

import type { JsonPath, Segment } from "@api-spec/lint-core"
import type { ZonePlan } from "./zones.ts"

/** Node of a filter or template expression (a jsep-shaped subset of JavaScript expressions). */
export type ExprNode =
  | { readonly kind: "literal"; readonly value: unknown }
  | { readonly kind: "identifier"; readonly name: string }
  | { readonly kind: "member"; readonly object: ExprNode; readonly property: ExprNode }
  | { readonly kind: "call"; readonly callee: ExprNode; readonly args: readonly ExprNode[] }
  | { readonly kind: "unary"; readonly operator: string; readonly argument: ExprNode }
  | { readonly kind: "binary"; readonly operator: string; readonly left: ExprNode; readonly right: ExprNode }
  | {
      readonly kind: "conditional"
      readonly test: ExprNode
      readonly consequent: ExprNode
      readonly alternate: ExprNode
    }
  | { readonly kind: "array"; readonly elements: readonly ExprNode[] }

/** What a filter sees of the node it is evaluated on. One mutable instance is reused for every evaluation. */
export interface FilterScope {
  /** `@` */
  readonly value: unknown
  /** `@property`: the key of the node, `null` at the root. */
  readonly key: Segment | null
  /** `@root` */
  readonly root: unknown
  /** Value `levels` steps above the node (1 = parent), `undefined` above the root. */
  ancestor(levels: number): unknown
  /** Key `levels` steps above the node (1 = key of the parent), `undefined` above the root (jsonpath-plus: `null`). */
  ancestorKey(levels: number): Segment | null | undefined
  /** Path from the root to the node. */
  path(): JsonPath
  /**
   * The resolving variant's member read (`FilterProgram.resolving`): what `object[key]` is where the filter runs (a
   * `$ref` replaced by its target); it throws `NeedsValue` where it cannot tell. Absent: plain member reads.
   */
  read?(object: unknown, key: unknown): unknown
}

/** A compiled filter expression and the facts the matcher uses to skip evaluations. */
export interface FilterProgram {
  readonly source: string
  readonly run: (scope: FilterScope) => boolean
  /** Can only be true when `@` is a non-null object or array. */
  readonly objectOnly: boolean
  /** Can only be true when `@property` equals this key (a top-level `@property === 'x'` conjunct). */
  readonly keyEq: string | undefined
  /** Reads `@parent`, `@parentProperty` or `@path`: the result depends on where the node is. */
  readonly usesContext: boolean
  /** Reads `@root`. */
  readonly usesRoot: boolean
  /**
   * The same filter with member reads through `FilterScope.read` (compiled on first use); a `NeedsValue` thrown by the
   * read propagates, any other error makes the filter false.
   */
  readonly resolving: () => (scope: FilterScope) => boolean
}

/**
 * One step of a lowered JSONPath expression. Member names compare with keys as strings (`0` matches index 0 and key
 * "0"), except `exact` ones (nimma's `indexOf` for a deep step that is not last): numbers match array indexes only and
 * strings object keys only.
 */
export type Step =
  | { readonly kind: "member"; readonly deep: boolean; readonly name: Segment; readonly exact: boolean }
  | { readonly kind: "union"; readonly deep: boolean; readonly names: readonly Segment[] }
  | { readonly kind: "wildcard"; readonly deep: boolean }
  | { readonly kind: "filter"; readonly deep: boolean; readonly program: FilterProgram }
  | { readonly kind: "slice"; readonly deep: boolean; readonly slice: SliceSpec }

/** `[start:end:step]` with the evaluation rule of the engine that runs the expression in Spectral. */
export interface SliceSpec {
  readonly start: number
  readonly end: number
  readonly step: number
  /** `nimma`: nimma 0.2.3's index test; `standard`: jsonpath-plus (the usual slice semantics); `none`: no index. */
  readonly rule: "nimma" | "standard" | "none"
  /** With a negative value, nimma takes the length from the value at this depth; -1: from the parent array. */
  readonly lengthAt: number
}

/**
 * Which engine runs the expression in Spectral: `nimma` for the expressions nimma 0.2.3 compiles, `fallback` for the
 * ones nimma hands to jsonpath-plus (syntax nimma does not parse, or the shapes nimma refuses as unsafe).
 */
export type Dialect = "nimma" | "fallback"

/** A parsed and lowered JSONPath expression. */
export interface PathExpression {
  readonly source: string
  readonly dialect: Dialect
  readonly steps: readonly Step[]
  /** Number of `^` applied to each match. */
  readonly up: number
  /** `~`: deliver the key instead of the value. */
  readonly key: boolean
  /** Only member steps, none deep: nimma looks the path up directly instead of walking (`fixed` fast path). */
  readonly fixed: boolean
  /** `$..` alone: the root and every object or array in the tree. */
  readonly allParents: boolean
  /** Filters nimma evaluates on the matched node instead of the node at their position (see README). */
  readonly finals: readonly FilterProgram[]
  /** How the expression shapes nimma's traversal zones (see README). */
  readonly zone: ZonePlan
  /**
   * jsonpath-plus syntax beyond the lenient grammar (`^` followed by more steps, `[/x]`, a trailing `.`): the
   * expression as jsonpath-plus tokenizes it, run by the port of its trace instead of the automaton (`steps` is empty).
   */
  readonly plus: PlusLink | undefined
}

/** Callback of `QueryPlan.run`. `path` is a fresh array the engine never touches again. */
export type MatchHandler = (expression: number, path: JsonPath, value: unknown, replayed: boolean) => void

export interface RunOptions {
  /** Do not descend into a node that is its own ancestor (cyclic trees). nimma has no such guard. */
  readonly circular?: boolean
  /**
   * Nodes that occur more than once in the tree (shared subtrees of a dereferenced document): the matches below the
   * first visit of a (node, state) pair are recorded and replayed under the path of later visits, flagged `replayed`.
   */
  readonly shared?: (node: object) => boolean
  /**
   * Nodes nimma would find frozen: its traversal zones stop at a frozen object. In Spectral, json-ref-resolver's
   * dereference (immer) freezes the resolved tree and every node of the entry it does not copy.
   */
  readonly frozen?: (node: object) => boolean
}

export interface RunStats {
  /** Nodes visited by the walk. */
  readonly visited: number
  /** Matches delivered from a recording instead of a walk. */
  readonly replayed: number
}

/** A `then.field` target: the path relative to the given node and the value there. */
export interface FieldTarget {
  readonly path: JsonPath
  readonly value: unknown
}

// jsonpath-plus expressions (plus.ts)

/** Where a token is applied: its link in the expression, the frame, and whether keys are tried literally first. */
export interface PlusStep {
  readonly expr: PlusLink
  readonly frame: PlusFrame
  readonly literal: boolean
}

/** One token of `toPathArray`, compiled: what `_trace` does with it. */
export interface PlusToken {
  /** The token as written: after `*` or a backtick, jsonpath-plus first tries it as a key. */
  readonly text: string
  /** `^`, `~` and value types end their frame: it does not apply the parent selectors they return. */
  readonly final: boolean
  readonly apply: (run: PlusTracer, step: PlusStep) => ParentSelector[]
}

/** The rest of an expression: a token and what follows it (jsonpath-plus' `expr` arrays as a shared list). */
export interface PlusLink {
  readonly token: PlusToken
  readonly next: PlusLink | null
}

/** A `^` that has not been applied yet: the frame that selected the node continues with `expr` from `path`. */
export interface ParentSelector {
  readonly path: JsonPath
  readonly expr: PlusLink | null
}

/** The values one `_trace` call receives besides the expression. */
export interface PlusFrame {
  readonly value: unknown
  readonly path: JsonPath
  readonly parent: unknown
  readonly parentKey: Segment | null
}

/** `[start:end:step]` as `_slice` reads it: an end of 0 (or none) is the length. */
export interface PlusSlice {
  readonly start: number
  readonly end: number | undefined
  readonly step: number
}

/** The `_trace` operations a compiled token uses (`PlusRun` of plus.ts). */
export interface PlusTracer {
  child(expr: PlusLink | null, frame: PlusFrame, key: Segment, literal: boolean): ParentSelector[]
  emit(path: JsonPath, value: unknown): ParentSelector[]
  trace(expr: PlusLink | null, frame: PlusFrame, literal?: boolean): ParentSelector[]
  wildcard(next: PlusLink | null, frame: PlusFrame): ParentSelector[]
  descend(expr: PlusLink, frame: PlusFrame): ParentSelector[]
  slice(slice: PlusSlice, next: PlusLink | null, frame: PlusFrame): ParentSelector[]
  filter(program: FilterProgram, next: PlusLink | null, frame: PlusFrame): ParentSelector[]
}
