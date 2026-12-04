// Test support for the native rule ports (`src/native/schema`, `src/native/asyncapi`): runs an IR native rule over
// the model of a document as the engine does (each node once per rule in crawl order, `create`, `check`,
// `finalize`, the context's `root`, `nodes` and `writtenRef`) and lists the reports as `pointer message`, with
// ` (key)` for a report on the key and ` <from pointer>` for a related `from` place.

import type { JsonPath, ModelNode, NativePlace, NativeReport, NativeRule, WrittenReference } from "@fast-lint/core"
import { buildModel, detectFormats } from "@fast-lint/model"
import type { NativeRuleImplementation, NativeRuleRequest } from "../src/native/schema/implementation.ts"

const pointer = (path: JsonPath): string => `/${path.map((segment) => String(segment)).join("/")}`

const place = (item: NativePlace | NativeReport, current: ModelNode | undefined): JsonPath => [
  ...((item.at ?? current)?.path ?? []),
  ...(item.path ?? []),
]

export interface RunOptions {
  /** The `$ref` as written at a path (the engine's `writtenRef`); default: none known. */
  readonly writtenRef?: (path: JsonPath) => WrittenReference | undefined
  /** Keep repeated reports (default: dropped, as the engine's de-duplication does). */
  readonly repeats?: boolean
}

/** The reports of a rule on a document. */
export const runRule = (rule: NativeRule, data: unknown, options: RunOptions = {}): string[] => {
  const formats = detectFormats(data)
  const model = buildModel(data, formats)
  const reports: string[] = []
  let current: ModelNode | undefined
  const context = {
    report: (report: NativeReport) => {
      const key = report.onKey === true ? " (key)" : ""
      const from = report.from === undefined ? "" : ` <${pointer(place(report.from, current))}>`
      reports.push(`${pointer(place(report, current))} ${report.message}${key}${from}`)
    },
    options: rule.options,
    document: { formats, data, source: null } as never,
    nodes: (kind: string) => model.nodes(kind),
    root: data,
    writtenRef: (at: ModelNode | JsonPath) => options.writtenRef?.("kind" in at ? at.path : at),
  }
  const state: unknown = rule.create?.()
  model.visit((node) => {
    if (!rule.on.includes(node.kind) && !node.canonical.some((kind) => rule.on.includes(kind))) return
    current = node
    if (rule.when === undefined || rule.when(node)) rule.check?.(node, context, state)
  })
  current = undefined
  rule.finalize?.(state, context)
  return options.repeats === true ? reports : [...new Set(reports)]
}

const NATIVE: NativeRuleRequest = { profile: "native", options: {}, facets: [null] }

/** Runs an implementation under a request (default: the native profile, no options, no facets). */
export const run = (
  implementation: NativeRuleImplementation,
  data: unknown,
  request: Partial<NativeRuleRequest> = {},
  options: RunOptions = {},
): string[] => runRule(implementation.create({ ...NATIVE, ...request }), data, options)

/** The Redocly profile with its `x-webhooks` vendor facet. */
export const REDOCLY: Partial<NativeRuleRequest> = { profile: "redocly", facets: [null, "x-webhooks"] }

/** An OpenAPI 3.0 document with the given components' schemas (and paths). */
export const oas30 = (schemas: unknown, paths: unknown = {}, extra: Record<string, unknown> = {}): unknown => ({
  openapi: "3.0.3",
  info: { title: "T", version: "1" },
  paths,
  components: { schemas },
  ...extra,
})

/** An OpenAPI 3.1 document with the given components' schemas. */
export const oas31 = (schemas: unknown, paths: unknown = {}): unknown => ({
  openapi: "3.1.0",
  info: { title: "T", version: "1" },
  paths,
  components: { schemas },
})
