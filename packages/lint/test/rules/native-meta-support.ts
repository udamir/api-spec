// Test support for native rules (imported by the tests only; the meta and security tests use only its document
// builders): builds a rule from its implementation and runs its tree-rule port on the tree engine as the engine runs
// it on the walk of a one-file bundle (references followed for `follow: "resolved"` positions), else its v1 form over
// the model crawl (each node once per rule, `check` with the rule's state, `finalize` after the crawl), listing each
// report as `pointer message` (`^` marks a report on the key), sorted.

import {
  toPointer,
  type JsonPath,
  type ModelNode,
  type NativeReport,
  type NativeRule,
  type WrittenReference,
} from "../../src/core/index.ts"
import { adaptNative, runTree, Sink } from "../../src/engine/tree/index.ts"
import { builtinTree } from "../../src/kinds/index.ts"
import { buildModel, detectFormats, treeKey } from "../../src/model/index.ts"
import type { NativeRuleImplementation, NativeRuleRequest } from "../../src/rules/native/meta/types.ts"
import { assertNativeStyle } from "./message-style.ts"

const pointer = (path: JsonPath): string => toPointer(path)

export interface RunOptions extends Partial<NativeRuleRequest> {
  readonly writtenRef?: (at: ModelNode | JsonPath) => WrittenReference | undefined
}

/** The reports of a rule's port on the tree engine's walk of a document (a bundle of one file). */
const runPort = (rule: NativeRule, data: unknown, options: RunOptions): string[] => {
  const sink = new Sink()
  const written = options.writtenRef
  const writtenRef = (path: JsonPath): WrittenReference | undefined => written?.(path)
  runTree({
    rules: [adaptNative(rule)],
    tree: builtinTree(treeKey(detectFormats(data))),
    root: data,
    sink,
    sinkTree: "model-raw",
    writtenRef,
    bundle: { source: null, data, root: data, bundled: false, writtenRef, unresolved: () => [] },
    follow: { entry: data },
  })
  const native = options.profile !== undefined && options.profile !== "redocly"
  const reports = sink.results.map((result) => {
    if (native && !result.error) assertNativeStyle(result.message)
    return `${pointer(result.path)}${result.extras?.onKey === true ? "^" : ""} ${result.message}`
  })
  return [...new Set(reports)].sort()
}

/** The reports of a rule on a document: its port on the tree engine, else its v1 form on the model crawl. */
export const runRule = (rule: NativeRule, data: unknown, options: RunOptions = {}): string[] =>
  rule.tree === undefined ? runModel(rule, data, options) : runPort(rule, data, options)

/** The reports of a rule's v1 form on the model crawl. */
const runModel = (rule: NativeRule, data: unknown, options: RunOptions): string[] => {
  const formats = detectFormats(data)
  const reports: string[] = []
  let current: ModelNode | undefined
  const context = {
    report: (report: NativeReport) => {
      if (options.profile !== undefined && options.profile !== "redocly") assertNativeStyle(report.message)
      const base = report.at?.path ?? current?.path ?? []
      const key = report.onKey === true ? "^" : ""
      reports.push(`${pointer([...base, ...(report.path ?? [])])}${key} ${report.message}`)
    },
    options: rule.options,
    document: { formats } as never,
    nodes: () => [],
    root: data,
    ...(options.writtenRef === undefined ? {} : { writtenRef: options.writtenRef }),
  }
  const state = rule.create?.()
  const seen = new Set<ModelNode>()
  buildModel(data, formats).visit((node) => {
    if (
      seen.has(node) ||
      (!(rule.on ?? []).includes(node.kind) && !node.canonical.some((kind) => (rule.on ?? []).includes(kind)))
    )
      return
    if (rule.families !== null && !rule.families.includes(node.family)) return
    seen.add(node)
    current = node
    rule.check?.(node, context, state)
  })
  current = undefined
  rule.finalize?.(state, context)
  return [...new Set(reports)].sort()
}

/** The reports of an implementation (native profile, no options, no facets: every check) on a document. */
export const run = (implementation: NativeRuleImplementation, data: unknown, options: RunOptions = {}): string[] =>
  runRule(
    implementation.create({
      profile: options.profile ?? "native",
      options: options.options ?? {},
      facets: options.facets ?? [null],
      alias: options.alias ?? null,
    }),
    data,
    { ...options, profile: options.profile ?? "native" },
  )

/** Under Redocly's profile (with its `x-webhooks` vendor facet unless facets are given). */
export const redocly = (implementation: NativeRuleImplementation, data: unknown, options: RunOptions = {}): string[] =>
  run(implementation, data, { facets: [null, "x-webhooks"], ...options, profile: "redocly" })

export const oas3 = (rest: Record<string, unknown> = {}, version = "3.0.3"): unknown => ({
  openapi: version,
  info: { title: "T", version: "1" },
  paths: {},
  ...rest,
})

export const oas2 = (rest: Record<string, unknown> = {}): unknown => ({
  swagger: "2.0",
  info: { title: "T", version: "1" },
  paths: {},
  ...rest,
})

export const async2 = (rest: Record<string, unknown> = {}): unknown => ({
  asyncapi: "2.6.0",
  info: { title: "T", version: "1" },
  channels: {},
  ...rest,
})

export const async3 = (rest: Record<string, unknown> = {}): unknown => ({
  asyncapi: "3.0.0",
  info: { title: "T", version: "1" },
  ...rest,
})
