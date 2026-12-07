// Checks of an object's value on the nodes of some kinds and, under Redocly's `x-webhooks` vendor facet, on the same
// objects written under an OpenAPI 3.0 document's `x-webhooks` (which the kind trees do not know), visited at the
// document.

import {
  getProp,
  isObject,
  type JsonPath,
  type NativeReport,
  type NodeView,
  type RuleContext,
  type Visitor,
} from "../../../core/index.ts"
import {
  lintsXWebhooks,
  METHODS,
  port,
  rootOf,
  rootState,
  xWebhookOperations,
  xWebhookPathItems,
  type PortRule,
  type Root,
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

export const below = (path: JsonPath, problem: Problem): Problem => ({
  ...problem,
  path: [...path, ...(problem.path ?? [])],
  ...(problem.from === undefined ? {} : { from: { path: [...path, ...problem.from.path] } }),
})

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

export interface ObjectPort {
  readonly kinds: readonly string[]
  readonly check: ObjectCheck
  /** The `x-webhooks` objects the rule checks under Redocly's vendor facet. */
  readonly xWebhooks?: XWebhookObjects
  /** Redocly: the path items' methods written without a value are operations with this problem. */
  readonly nullOperations?: Problem
  /** A further check of the OpenAPI document (after its `x-webhooks` objects). */
  readonly document?: Visitor<Root>
}

type ObjectVisitor = Visitor<Root>

const checkNode =
  (check: ObjectCheck): ObjectVisitor =>
  (node: NodeView, ctx: RuleContext<Root>) =>
    check(node.value, (problem) => ctx.report(problem), rootOf(node, ctx))

const checkXWebhooks =
  (check: ObjectCheck, objects: XWebhookObjects): ObjectVisitor =>
  (node, ctx) => {
    for (const object of objects(node))
      check(object.value, (problem) => ctx.report(below(object.path, problem)), node.value)
  }

const reportNullOperations =
  (problem: Problem): ObjectVisitor =>
  (node, ctx) => {
    for (const method of nullMethods(node.value)) ctx.report(below([method], problem))
  }

/** A port checking every node of its kinds (and the `x-webhooks` objects when the request selects them). */
export const objectPort = (request: NativeRuleRequest, spec: ObjectPort): PortRule<Root> => {
  const visit = checkNode(spec.check)
  const kinds: Record<string, ObjectVisitor> = {}
  for (const kind of spec.kinds) kinds[kind] = visit
  const objects = lintsXWebhooks(request) ? spec.xWebhooks : undefined
  const documents: ObjectVisitor[] = []
  if (objects !== undefined) documents.push(checkXWebhooks(spec.check, objects))
  if (spec.document !== undefined) documents.push(spec.document)
  if (documents.length > 0)
    kinds["oas:Document"] = (node, ctx) => {
      for (const document of documents) document(node, ctx)
    }
  if (spec.nullOperations !== undefined) kinds["oas:PathItem"] = reportNullOperations(spec.nullOperations)
  return port<Root>({ kinds, create: rootState })
}
