// Test support of the tree ports of the info, docs, tags, servers and security rules (design chapter 16, stage T1;
// imported by the tests only): a rule run on the model crawl (its v1 `check`, `native-meta-support.ts`) and, when it
// carries one, its port on the tree engine (`NativeRule.tree`), which must give the same reports. The implementations
// are the registry's (each v1 implementation carrying its port).

import { toPointer, type JsonPath } from "@aspec/lint-core"
import { adaptNative, runTree, Sink } from "@aspec/lint-engine/tree"
import { builtinTree } from "@aspec/lint-kinds"
import { detectFormats, treeKey } from "@aspec/lint-model"
import { expect } from "vite-plus/test"
import { metaRules } from "../src/native/meta/registry.ts"
import { serverSecurityDefined as serverSecurityV1 } from "../src/native/meta/security.ts"
import * as tree from "../src/native/meta/tree/index.ts"
import { ported } from "../src/native/meta/tree/support.ts"
import type { NativeRuleImplementation } from "../src/native/types.ts"
import { assertNativeStyle } from "./message-style.ts"
import { run as runModel, type RunOptions } from "./native-meta-support.ts"

export { async2, async3, oas2, oas3 } from "./native-meta-support.ts"

/** The reports of an implementation's port on the tree engine; undefined when its rule carries none. */
export const runPort = (
  implementation: NativeRuleImplementation,
  data: unknown,
  options: RunOptions = {},
): string[] | undefined => {
  const profile = options.profile ?? "native"
  const rule = implementation.create({
    profile,
    options: options.options ?? {},
    facets: options.facets ?? [null],
    alias: options.alias ?? null,
  })
  if (rule.tree === undefined) return undefined
  const sink = new Sink()
  const written = options.writtenRef
  runTree({
    rules: [adaptNative(rule)],
    tree: builtinTree(treeKey(detectFormats(data))),
    root: data,
    sink,
    sinkTree: "model-raw",
    ...(written === undefined ? {} : { writtenRef: (path: JsonPath) => written(path)?.ref }),
  })
  const reports = sink.results.map((result) => {
    if (!result.error && profile !== "redocly") assertNativeStyle(result.message)
    return `${toPointer(result.path)}${result.extras?.onKey === true ? "^" : ""} ${result.message}`
  })
  return [...new Set(reports)].sort()
}

/** The reports of an implementation on the model crawl, checked equal to its port's on the tree engine. */
export const run = (implementation: NativeRuleImplementation, data: unknown, options: RunOptions = {}): string[] => {
  const model = runModel(implementation, data, options)
  const port = runPort(implementation, data, options)
  if (port !== undefined) expect(port).toEqual(model)
  return model
}

/** Under Redocly's profile (with its `x-webhooks` vendor facet unless facets are given). */
export const redocly = (implementation: NativeRuleImplementation, data: unknown, options: RunOptions = {}): string[] =>
  run(implementation, data, { facets: [null, "x-webhooks"], ...options, profile: "redocly" })

const meta = (id: string): NativeRuleImplementation => {
  const implementation = metaRules[id]
  if (implementation === undefined) throw new Error(`no meta rule ${id}`)
  return implementation
}

export const infoContact = meta("info-contact")
export const infoLicense = meta("info-license")
export const licenseUrl = meta("license-url")
export const tagDescription = meta("tag-description")
export const tagsAlphabetical = meta("tags-alphabetical")
export const noDuplicatedTagNames = meta("no-duplicated-tag-names")
export const operationTags = meta("operation-tags")
export const operationTagDefined = meta("operation-tag-defined")
export const operationSingularTag = meta("operation-singular-tag")
export const operationDescription = meta("operation-description")
export const operationSummary = meta("operation-summary")
export const parameterDescription = meta("parameter-description")
export const noUnsafeMarkdown = meta("no-unsafe-markdown")
export const noEmptyServers = meta("no-empty-servers")
export const noServerExampleCom = meta("no-server-example.com")
export const noServerTrailingSlash = meta("no-server-trailing-slash")
export const serverVariables = meta("server-variables")
export const operationSecurityDefined = meta("operation-security-defined")
export const operationSecurityRequired = meta("operation-security-required")
/** Not in the registry (the `asyncapi` group's rule); its checks are `operation-security-defined`'s. */
export const serverSecurityDefined = ported(serverSecurityV1, tree.serverSecurityDefined)
