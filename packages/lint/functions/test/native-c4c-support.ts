// Test support for the native rule ports (`src/native/schema`, `src/native/asyncapi`): runs an IR native rule over
// the model of a document as the engine does (each node once per rule in crawl order, `create`, `check`,
// `finalize`, the context's `root`, `nodes` and `writtenRef`) and lists the reports as `pointer message`, with
// ` (key)` for a report on the key and ` <from pointer>` for a related `from` place. A rule that carries its tree-rule
// port (`NativeRule.tree`, stage T1) is also run on the tree engine, whose reports must be the same (in any order).

import type {
  Format,
  JsonPath,
  ModelNode,
  NativePlace,
  NativeReport,
  NativeRule,
  WrittenReference,
} from "@aspec/lint-core"
import { adaptNative, runTree, Sink } from "@aspec/lint-engine/tree"
import { builtinTree } from "@aspec/lint-kinds"
import { buildModel, detectFormats, treeKey } from "@aspec/lint-model"
import type { NativeRuleImplementation, NativeRuleRequest } from "../src/native/schema/implementation.ts"
import { assertNativeStyle } from "./message-style.ts"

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
  /** Check each message against the style guide (the native profile). */
  readonly native?: boolean
  /** Add a report's suggestions (` suggest=a|b`) and own documentation URL (` docs=<url>`). */
  readonly extras?: boolean
  /** The formats detected among (default: every format of `ALL_FORMATS`). */
  readonly formats?: readonly Format[]
  /** The host's loaded source descriptions (`NativeRuleContext.sourceDocument`). */
  readonly sourceDocument?: (url: string) => unknown
}

const extrasOf = (report: NativeReport): string => {
  const suggest = report.suggest === undefined ? "" : ` suggest=${report.suggest.map(String).join("|")}`
  return suggest + (report.documentationUrl === undefined ? "" : ` docs=${report.documentationUrl}`)
}

/** The reports of a rule's tree-rule port on a document, run by the tree engine, in the lines of `runRule`. */
export const runTreeRule = (rule: NativeRule, data: unknown, options: RunOptions = {}): string[] => {
  const formats = options.formats === undefined ? detectFormats(data) : detectFormats(data, options.formats)
  const sink = new Sink()
  runTree({
    rules: [adaptNative(rule)],
    tree: builtinTree(treeKey(formats)),
    root: data,
    sink,
    sinkTree: "model-raw",
    writtenRef: (path) => options.writtenRef?.(path)?.ref,
  })
  const lines = sink.results.map((result) => {
    const extras = result.extras
    const key = extras?.onKey === true ? " (key)" : ""
    const from = extras?.from === undefined ? "" : ` <${pointer(extras.from.path)}>`
    const suggest =
      extras === undefined || extras.suggest.length === 0 ? "" : ` suggest=${extras.suggest.map(String).join("|")}`
    const docs = extras?.documentationUrl === undefined ? "" : ` docs=${extras.documentationUrl}`
    const more = options.extras === true ? suggest + docs : ""
    return `${pointer(result.path)} ${result.message}${key}${from}${more}`
  })
  return [...new Set(lines)]
}

/** Throws when the port's reports are not the v1 rule's (as sets). */
const sameOnTree = (rule: NativeRule, data: unknown, options: RunOptions, model: readonly string[]): void => {
  const expected = [...new Set(model)].sort()
  const got = runTreeRule(rule, data, options).sort()
  if (expected.length !== got.length || expected.some((line, index) => line !== got[index]))
    throw new Error(
      `tree port of ${rule.name} differs:\nmodel ${JSON.stringify(expected)}\ntree  ${JSON.stringify(got)}`,
    )
}

/** The reports of a rule on a document. */
export const runRule = (rule: NativeRule, data: unknown, options: RunOptions = {}): string[] => {
  const reports = runModelRule(rule, data, options)
  if (rule.tree !== undefined) sameOnTree(rule, data, options, reports)
  return reports
}

const runModelRule = (rule: NativeRule, data: unknown, options: RunOptions = {}): string[] => {
  const formats = options.formats === undefined ? detectFormats(data) : detectFormats(data, options.formats)
  const model = buildModel(data, formats)
  const reports: string[] = []
  let current: ModelNode | undefined
  const context = {
    report: (report: NativeReport) => {
      if (options.native === true) assertNativeStyle(report.message)
      const key = report.onKey === true ? " (key)" : ""
      const from = report.from === undefined ? "" : ` <${pointer(place(report.from, current))}>`
      const extras = options.extras === true ? extrasOf(report) : ""
      reports.push(`${pointer(place(report, current))} ${report.message}${key}${from}${extras}`)
    },
    options: rule.options,
    document: { formats, data, source: null } as never,
    nodes: (kind: string) => model.nodes(kind),
    root: data,
    writtenRef: (at: ModelNode | JsonPath) => options.writtenRef?.("kind" in at ? at.path : at),
    ...(options.sourceDocument === undefined ? {} : { sourceDocument: options.sourceDocument }),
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
): string[] => {
  const full = { ...NATIVE, ...request }
  return runRule(implementation.create(full), data, { ...options, native: full.profile !== "redocly" })
}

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
