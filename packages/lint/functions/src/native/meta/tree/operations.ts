// The tree form of `../operations.ts`: a check of an object's value on the nodes of some kinds and, under Redocly's
// `x-webhooks` vendor facet, on the same objects written under an OpenAPI 3.0 document's `x-webhooks` (which the kind
// trees do not know), visited at the document.

import type { NodeView, RuleContext, Visitor } from "@aspec/lint-core"
import { below, nullMethods, type ObjectCheck, type Problem, type XWebhookObjects } from "../operations.ts"
import { lintsXWebhooks } from "../support.ts"
import type { NativeRuleRequest } from "../types.ts"
import { port, rootOf, rootState, type PortRule, type Root } from "./support.ts"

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
