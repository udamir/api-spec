// What rules report during a run, before the results pipeline: raw results with the tree their path belongs to,
// pending promises of async functions, and the rule errors of D-07.

import { errorMessage, getArray, getProp, isObject, type JsonPath, type Rule, type Segment } from "@fast-lint/core"

/** The tree a raw path belongs to: the compat trees, or a model crawled over the raw or the resolved tree. */
export type Tree = "resolved" | "unresolved" | "model-raw" | "model-resolved"

export interface RawResult {
  readonly rule: Rule
  readonly path: JsonPath
  readonly message: string
  readonly tree: Tree
  /** A `rule-error` (D-07): the message is final, the severity is error. */
  readonly error: boolean
}

export class Sink {
  readonly results: RawResult[] = []
  readonly promises: Promise<void>[] = []
  readonly #failed = new Set<string>()

  add(rule: Rule, tree: Tree, path: JsonPath, message: string): void {
    this.results.push({ rule, path, message, tree, error: false })
  }

  /** Reports the first failure of a rule; later failures of the same rule are not repeated. */
  fail(rule: Rule, tree: Tree, path: JsonPath, message: string): void {
    if (this.#failed.has(rule.name)) return
    this.#failed.add(rule.name)
    this.results.push({ rule, path, message: `Rule "${rule.name}": ${message}`, tree, error: true })
  }
}

/** spectral-core's wording for a function that throws (`lintNode`). */
export const threwMessage = (functionName: string, error: unknown): string =>
  `Function "${functionName}" threw an exception${error instanceof Error ? `: ${error.message}` : ""}`

/** The message of a promise rejection or an invalid output. */
export const failedMessage = (functionName: string, error: unknown): string =>
  `Function "${functionName}" failed: ${errorMessage(error)}`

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
