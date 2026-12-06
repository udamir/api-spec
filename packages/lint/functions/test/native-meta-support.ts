// Test support for the C4a native rules (imported by the tests only): builds a rule from its implementation and runs
// it over the model crawl as the engine does (each node once per rule, `check` with the rule's state, `finalize`
// after the crawl), listing each report as `pointer message` (`^` marks a report on the key), sorted.

import {
  toPointer,
  type JsonPath,
  type ModelNode,
  type NativeReport,
  type NativeRule,
  type WrittenReference,
} from "@aspec/lint-core"
import { buildModel, detectFormats } from "@aspec/lint-model"
import type { NativeRuleImplementation, NativeRuleRequest } from "../src/native/meta/types.ts"
import { assertNativeStyle } from "./message-style.ts"

const pointer = (path: JsonPath): string => toPointer(path)

export interface RunOptions extends Partial<NativeRuleRequest> {
  readonly writtenRef?: (at: ModelNode | JsonPath) => WrittenReference | undefined
}

/** The reports of a rule on a document. */
export const runRule = (rule: NativeRule, data: unknown, options: RunOptions = {}): string[] => {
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
