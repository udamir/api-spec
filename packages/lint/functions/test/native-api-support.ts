// Test support for the native API rules of C4b (imported by the tests only): creates a rule from its implementation
// and runs it over the model crawl as the engine does (each node once per rule, `check` with the rule's state,
// `finalize` after the crawl), listing the reports as `[file#]pointer[@key] message[ from pointer][ !forced severity]` lines.

import {
  errorMessage,
  type JsonPath,
  type ModelNode,
  type NativePlace,
  type NativeRule,
  type NativeReport,
  type NativeRuleContext,
  type UnresolvedReference,
  type WrittenReference,
} from "@aspec/lint-core"
import { buildModel, detectFormats } from "@aspec/lint-model"
import type { NativeRuleImplementation, NativeRuleRequest } from "../src/native/api/types.ts"
import { assertNativeStyle } from "./message-style.ts"
import { runPort } from "./native-api-tree.ts"

const pointer = (path: JsonPath): string => path.map((segment) => `/${String(segment)}`).join("")

const placePath = (place: NativePlace | NativeReport, current: ModelNode | undefined): JsonPath => [
  ...(place.at?.path ?? current?.path ?? []),
  ...(place.path ?? []),
]

const line = (report: NativeReport, current: ModelNode | undefined): string => {
  const at = report.location === undefined ? placePath(report, current) : report.location.path
  const file = report.location === undefined ? "" : `${String(report.location.source)}#`
  const from = report.from === undefined ? "" : ` from ${pointer(placePath(report.from, current))}`
  const severity = report.severity === undefined ? "" : ` !${String(report.severity)}`
  return `${file}${pointer(at)}${report.onKey === true ? "@key" : ""} ${report.message}${from}${severity}`
}

export interface RunOptions extends Partial<NativeRuleRequest> {
  readonly unresolved?: readonly UnresolvedReference[]
  /** The `$ref` as written at a path (the engine's `writtenRef` on the bundle), by pointer. */
  readonly written?: Readonly<Record<string, WrittenReference>>
  /** The entry's source and data as written (default: no source, the data itself). */
  readonly source?: string
  readonly entry?: unknown
}

/**
 * The reports of an implementation's rule on `data` (default request: the native profile, no options). A rule with a
 * tree port (stage T1) runs on the tree engine too and must report the same (as a multiset); a `check` that throws must
 * give the port's rule error.
 */
export const runNative = (
  implementation: NativeRuleImplementation,
  data: unknown,
  options: RunOptions = {},
): string[] => {
  const request = requestOf(options)
  const rule = implementation.create(request)
  if (rule.tree === undefined) return runModel(rule, data, options)
  const port = runPort(rule, data, options.written)
  let model: string[]
  try {
    model = runModel(rule, data, options)
  } catch (error) {
    const thrown = `threw an exception: ${errorMessage(error)}`
    if (!port.some((item) => item.includes(thrown))) throw new Error(`port: ${port.join("\n")}`, { cause: error })
    throw error
  }
  if (JSON.stringify(port.toSorted()) !== JSON.stringify(model.toSorted()))
    throw new Error(
      `port and v1 rule differ:\n  v1:   ${model.toSorted().join("\n        ")}\n  port: ${port.toSorted().join("\n        ")}`,
    )
  return model
}

const requestOf = (options: RunOptions): NativeRuleRequest => ({
  profile: options.profile ?? "native",
  options: options.options ?? {},
  facets: options.facets ?? [null],
  alias: options.alias ?? null,
})

/** The reports of the v1 rule on the model crawl. */
const runModel = (rule: NativeRule, data: unknown, options: RunOptions): string[] => {
  const request = requestOf(options)
  const formats = detectFormats(data)
  const model = buildModel(data, formats)
  const reports: string[] = []
  let current: ModelNode | undefined
  const written = options.written
  const context: NativeRuleContext = {
    report: (report) => {
      if (request.profile !== "redocly") assertNativeStyle(report.message)
      reports.push(line(report, current))
    },
    options: rule.options,
    document: {
      formats,
      source: options.source ?? null,
      data: options.entry ?? data,
    } as unknown as NativeRuleContext["document"],
    nodes: (kind) => model.nodes(kind),
    root: data,
    ...(options.unresolved === undefined ? {} : { unresolvedReferences: () => options.unresolved ?? [] }),
    ...(written === undefined
      ? {}
      : { writtenRef: (at: ModelNode | JsonPath) => written[pointer("kind" in at ? at.path : at)] }),
  }
  const state = rule.create?.()
  const seen = new Set<ModelNode>()
  model.visit((node) => {
    if (seen.has(node) || (!rule.on.includes(node.kind) && !node.canonical.some((kind) => rule.on.includes(kind))))
      return
    seen.add(node)
    current = node
    rule.check?.(node, context, state)
  })
  current = undefined
  rule.finalize?.(state, context)
  return reports
}

/** The reports under both profiles. */
export const runBoth = (
  implementation: NativeRuleImplementation,
  data: unknown,
  options: RunOptions = {},
): { native: string[]; redocly: string[] } => ({
  native: runNative(implementation, data, { ...options, profile: "native" }),
  redocly: runNative(implementation, data, { ...options, profile: "redocly" }),
})

/** A small OpenAPI document of a version (`2.0`, `3.0.3`, `3.1.0`, `3.2.0`) with the given members. */
export const openapi = (version: string, members: Record<string, unknown> = {}): Record<string, unknown> =>
  version === "2.0"
    ? { swagger: "2.0", info: { title: "t", version: "1" }, paths: {}, ...members }
    : { openapi: version, info: { title: "t", version: "1" }, paths: {}, ...members }
