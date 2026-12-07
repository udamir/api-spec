// Test support of the info, docs, tags, servers and security rules (imported by the tests only): a rule's tree rule
// (`NativeRule.tree`) run on the tree engine, its reports listed as `pointer message` (`^` marks a report on the key),
// sorted. The implementations are the registry's.

import { toPointer, type JsonPath } from "../../src/core/index.ts"
import { adaptNative, runTree, Sink } from "../../src/engine/tree/index.ts"
import { builtinTree } from "../../src/kinds/index.ts"
import { detectFormats, treeKey } from "../../src/model/index.ts"
import { metaRules } from "../../src/rules/native/meta/registry.ts"
import type { NativeRuleImplementation } from "../../src/rules/native/types.ts"
import { assertNativeStyle } from "./message-style.ts"
import type { RunOptions } from "./native-meta-support.ts"

export { async2, async3, oas2, oas3 } from "./native-meta-support.ts"

/** The reports of an implementation's tree rule on the tree engine. */
export const run = (implementation: NativeRuleImplementation, data: unknown, options: RunOptions = {}): string[] => {
  const profile = options.profile ?? "native"
  const rule = implementation.create({
    profile,
    options: options.options ?? {},
    facets: options.facets ?? [null],
    alias: options.alias ?? null,
  })
  if (rule.tree === undefined) throw new Error(`${rule.name} has no tree rule`)
  const sink = new Sink()
  const written = options.writtenRef
  runTree({
    rules: [adaptNative(rule)],
    tree: builtinTree(treeKey(detectFormats(data))),
    root: data,
    sink,
    sinkTree: "model-raw",
    ...(written === undefined ? {} : { writtenRef: (path: JsonPath) => written(path) }),
  })
  const reports = sink.results.map((result) => {
    if (!result.error && profile !== "redocly") assertNativeStyle(result.message)
    return `${toPointer(result.path)}${result.extras?.onKey === true ? "^" : ""} ${result.message}`
  })
  return [...new Set(reports)].sort()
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
export { serverSecurityDefined } from "../../src/rules/native/meta/security.ts"
