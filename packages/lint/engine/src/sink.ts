// What rules report during a run, before the results pipeline: raw results with the tree their path belongs to,
// pending promises of async functions, and the rule errors of D-07.

import {
  errorMessage,
  getArray,
  getProp,
  isObject,
  type FileLocation,
  type JsonPath,
  type Range,
  type RuleBase,
  type Segment,
  type Suggestion,
  type SeverityNumber,
} from "@api-spec/lint-core"

/** The tree a raw path belongs to: the compat trees, or a model crawled over the raw or the resolved tree. */
export type Tree = "resolved" | "unresolved" | "model-raw" | "model-resolved"

/** A place a native rule reported: a path of the result's tree, or a place in a file of the bundle. */
export interface RawPlace {
  readonly path: JsonPath
  readonly location: FileLocation | undefined
  readonly onKey: boolean
  readonly message: string | undefined
}

/** What a native report adds to its path (design 13 F2, F6, and reports at file locations). */
export interface RawExtras {
  readonly location: FileLocation | undefined
  readonly onKey: boolean
  readonly from: RawPlace | undefined
  readonly related: readonly RawPlace[]
  /** Redocly's `suggest`; empty when the report has none. */
  readonly suggest: readonly Suggestion[]
  /** The severity the report forces (Redocly's `forceSeverity`); undefined: the rule's. */
  readonly severity: SeverityNumber | undefined
  /** The report's documentation URL (Redocly's per-report `reference`); undefined: the rule's. */
  readonly documentationUrl: string | undefined
  /** The range in the document's text the report names (`Report.range`); absent: where the path is written. */
  readonly range?: Range
}

export interface RawResult {
  readonly rule: RuleBase
  readonly path: JsonPath
  readonly message: string
  readonly tree: Tree
  /** A `rule-error` (D-07): the message is final, the severity is error. */
  readonly error: boolean
  /** Places beyond the path; only native reports that name some have them. */
  readonly extras: RawExtras | undefined
}

export class Sink {
  readonly results: RawResult[] = []
  readonly promises: Promise<void>[] = []
  readonly #failed = new Set<string>()

  add(rule: RuleBase, tree: Tree, path: JsonPath, message: string): void {
    this.results.push({ rule, path, message, tree, error: false, extras: undefined })
  }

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

/** spectral-core's wording for a function that throws (`lintNode`). */
export const threwMessage = (functionName: string, error: unknown): string =>
  `Function "${functionName}" threw an exception${error instanceof Error ? `: ${error.message}` : ""}`

/** The message of a promise rejection or an invalid output. */
export const failedMessage = (functionName: string, error: unknown): string =>
  `Function "${functionName}" failed: ${errorMessage(error)}`

/**
 * A failure of a Spectral function a tree rule hosts (`@api-spec/lint-compat`'s `hosted` and `spectralKernel`), worded as
 * Spectral's runner words it (`threwMessage`, `failedMessage`): the tree route reports its message as it is, at the
 * function's lint target (`path`, a path of the walked tree), not as the failure of the visitor that called it.
 */
export class FunctionFailure extends Error {
  readonly path: JsonPath

  constructor(message: string, path: JsonPath) {
    super(message)
    this.name = "FunctionFailure"
    this.path = path
  }
}

/**
 * A path segment as Spectral reads it (`decodeSegmentFragment` turns anything but a string into `String(segment)`, so
 * an array `["paths"]` is `"paths"`); `undefined` for a value `String` throws on (Spectral's lint would fail).
 */
const toSegment = (value: unknown): Segment | undefined => {
  if (typeof value === "string" || typeof value === "number") return value
  try {
    return String(value)
  } catch {
    return undefined
  }
}

/** A function result Spectral can process: an object with a string `message` and an optional array `path`. */
export const resultParts = (result: unknown): { message: string; path: JsonPath | undefined } | undefined => {
  if (!isObject(result)) return undefined
  const message = getProp(result, "message")
  const path = getProp(result, "path")
  if (typeof message !== "string") return undefined
  if (path === undefined) return { message, path: undefined }
  const segments = getArray(result, "path")?.map(toSegment)
  if (segments === undefined || !segments.every((segment) => segment !== undefined)) return undefined
  return { message, path: segments }
}
