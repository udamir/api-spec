// `operation-security-defined` (and `server-security-defined` of the same checks) as a tree rule (class C: the list's
// owner, the document's schemes, the `$ref` as written): each security requirement of OpenAPI and AsyncAPI 2, and each
// item of an AsyncAPI 3 security list (inline at the item; a `$ref` at its site with `node.ref()`, resolved or not),
// with the v1 checks of `../security.ts` and `../security-async3.ts`.

import { type NodeView, type RuleContext, type Visitor } from "@aspec/lint-core"
import { below, xWebhookSecurity, type Problem } from "../operations.ts"
import {
  checkRequirement,
  checksFor,
  operationSpec,
  REQUIREMENT,
  serverSpec,
  type Checks,
  type RuleSpec,
} from "../security.ts"
import { ASYNC3_HOLDERS, checkReference, checkSchemeScopes, type SchemeReport } from "../security-async3.ts"
import { schemeUse } from "../security-schemes.ts"
import { at, port, rootOf, rootState, versionOf, type Port, type Root } from "./support.ts"

type Visit = Visitor<Root>

/** The checks of the lists a node's owner holds: the servers' lists or every other one (`../security.ts`). */
const checksAt = (spec: RuleSpec, server: boolean): Checks | undefined =>
  checksFor(spec.checks, server === (spec.lists === "servers"), spec.scopesEverywhere)

const requirement =
  (spec: RuleSpec): Visit =>
  (node, ctx) => {
    const checks = checksAt(spec, node.parent()?.kind === "asyncapi:Server")
    if (checks !== undefined)
      checkRequirement(node.value, rootOf(node, ctx), checks, (problem: Problem) => ctx.report(problem))
  }

/**
 * The checks of an AsyncAPI 3 security list item: by the holder above it (an Operation, an OperationTrait or a Server:
 * the only kind nodes whose lists hold Security Scheme positions). The document's version also tells an item from an
 * AsyncAPI 2 requirement written as a `$ref` below an Operation or a Server (the `ref` visitor sees both).
 */
const itemChecks = (spec: RuleSpec, node: NodeView): Checks | undefined => {
  const holder = node.parent()
  if (holder === undefined || !ASYNC3_HOLDERS.includes(holder.kind) || versionOf(node) !== "async3") return undefined
  return checksAt(spec, holder.kind === "asyncapi:Server" || holder.parent()?.kind === "asyncapi:Server")
}

const schemeReport =
  (ctx: RuleContext<Root>): SchemeReport =>
  (message, path, onKey, extra) =>
    ctx.report(at(path, { message, ...(onKey === true ? { onKey } : {}), ...extra }))

/** An AsyncAPI 3 security list item; `written` is the `$ref` as written at a site (absent for an inline item). */
const checkItem = (node: NodeView, ctx: RuleContext<Root>, checks: Checks, written: string | undefined): void => {
  const root = rootOf(node, ctx)
  const use = schemeUse(node.value, node.path, root)
  const report = schemeReport(ctx)
  if (checks.scheme && written !== undefined) checkReference(use, written, checks, report)
  if (checks.scopes) checkSchemeScopes(use, root, checks, report)
}

/** An item written inline (a target reached through a `$ref` is checked at its site: its parent is the site). */
const inlineItem =
  (spec: RuleSpec): Visit =>
  (node, ctx) => {
    const checks = itemChecks(spec, node)
    if (checks !== undefined) checkItem(node, ctx, checks, undefined)
  }

/** An item written as a `$ref` (resolved or not), at its site: the `$ref` as written in its file. */
const siteItem =
  (spec: RuleSpec): Visit =>
  (node, ctx) => {
    const checks = itemChecks(spec, node)
    if (checks !== undefined) checkItem(node, ctx, checks, node.ref()?.written)
  }

const xWebhooks =
  (checks: Checks): Visit =>
  (node, ctx) => {
    for (const { value, path } of xWebhookSecurity(node))
      checkRequirement(value, node.value, checks, (problem) => ctx.report(below(path, problem)))
  }

const securityPort = (spec: RuleSpec) => {
  const visit = requirement(spec)
  const kinds: Record<string, Visit> = {}
  for (const kind of REQUIREMENT) kinds[kind] = visit
  kinds["asyncapi:SecurityScheme"] = inlineItem(spec)
  if (spec.xWebhooks) kinds["oas:Document"] = xWebhooks(spec.checks)
  return port<Root>({ kinds, ref: siteItem(spec), once: false, create: rootState })
}

export const operationSecurityDefined: Port = (request) => securityPort(operationSpec(request))
export const serverSecurityDefined: Port = (request) => securityPort(serverSpec(request))
