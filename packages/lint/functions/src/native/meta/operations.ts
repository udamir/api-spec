// Checks of an object that run on model nodes of some kinds and, under Redocly's `x-webhooks` vendor facet, on the
// same objects written under an OpenAPI 3.0 document's `x-webhooks` (which the model does not know).

import {
  getProp,
  isObject,
  type FormatFamily,
  type JsonPath,
  type NativeReport,
  type NativeRule,
} from "@aspec/lint-core"
import {
  lintsXWebhooks,
  METHODS,
  nativeRule,
  xWebhookOperations,
  xWebhookPathItems,
  type CheckedRule,
  type XWebhookObject,
} from "./support.ts"
import type { NativeRuleRequest } from "./types.ts"

/** What a check reports: a message and a place below the checked object. */
export type Problem = Pick<NativeReport, "message" | "path" | "onKey" | "suggest" | "documentationUrl"> & {
  readonly from?: { readonly path: JsonPath }
}

/** A check of one object's value; `root` is the document (the bundle). */
export type ObjectCheck = (value: unknown, report: (problem: Problem) => void, root: unknown) => void

/** Objects of `x-webhooks` a rule checks. */
export type XWebhookObjects = (document: { readonly value: unknown }) => XWebhookObject[]

export interface ObjectRule {
  readonly name: string
  readonly on: readonly string[]
  readonly families: readonly FormatFamily[]
  readonly documentationUrl: string | null
  readonly check: ObjectCheck
  /** The `x-webhooks` objects the rule checks under Redocly's vendor facet. */
  readonly xWebhooks?: XWebhookObjects
}

export const below = (path: JsonPath, problem: Problem): Problem => ({
  ...problem,
  path: [...path, ...(problem.path ?? [])],
  ...(problem.from === undefined ? {} : { from: { path: [...path, ...problem.from.path] } }),
})

/** A rule checking every node of its kinds (and the `x-webhooks` objects when the request selects them). */
export const objectRule = (request: NativeRuleRequest, spec: ObjectRule): CheckedRule => {
  const objects = lintsXWebhooks(request) ? spec.xWebhooks : undefined
  if (objects === undefined)
    return nativeRule(spec.name, {
      on: spec.on,
      families: spec.families,
      documentationUrl: spec.documentationUrl,
      check: (node, context) => spec.check(node.value, (problem) => context.report(problem), context.root),
    })
  return nativeRule(spec.name, {
    on: [...spec.on, "oas:Document"],
    families: spec.families,
    documentationUrl: spec.documentationUrl,
    check: (node, context) => {
      if (node.kind !== "oas:Document") spec.check(node.value, (problem) => context.report(problem), context.root)
      else
        for (const object of objects(node))
          spec.check(object.value, (problem) => context.report(below(object.path, problem)), context.root)
    },
  })
}

/** The parameters written inline in a list (a `$ref`'d one is linted where it is written). */
const inlineParameters = (list: unknown, path: JsonPath): XWebhookObject[] =>
  Array.isArray(list)
    ? list.flatMap((parameter: unknown, i) =>
        isObject(parameter) && getProp(parameter, "$ref") === undefined
          ? [{ value: parameter, path: [...path, i] }]
          : [],
      )
    : []

/** The inline parameters of `x-webhooks` path items and their operations. */
export const xWebhookParameters: XWebhookObjects = (document) => [
  ...xWebhookPathItems(document).flatMap(({ value, path }) =>
    inlineParameters(getProp(value, "parameters"), [...path, "parameters"]),
  ),
  ...xWebhookOperations(document).flatMap(({ value, path }) =>
    inlineParameters(getProp(value, "parameters"), [...path, "parameters"]),
  ),
]

/** The operations of `x-webhooks` path items. */
export const xWebhookOperationObjects: XWebhookObjects = xWebhookOperations

const serverList = (owner: XWebhookObject): XWebhookObject[] => {
  const servers = getProp(owner.value, "servers")
  return Array.isArray(servers)
    ? servers.map((value: unknown, i) => ({ value, path: [...owner.path, "servers", i] }))
    : []
}

/** The servers of `x-webhooks` path items and their operations. */
export const xWebhookServers: XWebhookObjects = (document) => [
  ...xWebhookPathItems(document).flatMap(serverList),
  ...xWebhookOperations(document).flatMap(serverList),
]

/** The security requirements of `x-webhooks` operations. */
export const xWebhookSecurity: XWebhookObjects = (document) =>
  xWebhookOperations(document).flatMap(({ value, path }) => {
    const list = getProp(value, "security")
    return Array.isArray(list) ? list.map((item: unknown, i) => ({ value: item, path: [...path, "security", i] })) : []
  })

/** The methods of a path item written without a value (`get:`), which Redocly still visits as operations. */
export const nullMethods = (pathItem: unknown): string[] =>
  METHODS.filter((method) => getProp(pathItem, method) === null)

/** A rule that also reports `null` operations of path items (Redocly's walk visits them). */
export const withNullOperations = (rule: CheckedRule, problem: Problem): NativeRule => ({
  ...rule,
  on: [...(rule.on ?? []), "oas:PathItem"],
  check: (node, context) => {
    if (node.kind !== "oas:PathItem") rule.check(node, context, undefined)
    else for (const method of nullMethods(node.value)) context.report(below([method], problem))
  },
})
