// `operation-security-defined` and `server-security-defined`: security requirements name schemes the document
// defines, and OAuth2 scopes the scheme declares. Chapter 15: operation-security-defined merged (the `scheme` and
// `scopes` facets, `requireScopes`), server-security-defined Spectral's check of AsyncAPI server requirements (with
// scopes). Redocly's profile: `security-defined` (its `scheme` and `server` facets) and `security-scopes-defined`
// (every requirement list, servers included).
//
// A class C tree rule (the list's owner, the document's schemes, the `$ref` as written): each security requirement of
// OpenAPI and AsyncAPI 2, and each item of an AsyncAPI 3 security list (inline at the item; a `$ref` at its site with
// `node.ref()`, resolved or not). `server-security-defined` is the `asyncapi` group's rule; `serverSecurityDefined`
// here is the scheme part of server lists that `operation-security-defined`'s checks share, kept for its unit tests.

import {
  getProp,
  isObject,
  type NativeRule,
  type NodeView,
  type RuleContext,
  type Visitor,
} from "../../../core/index.ts"
import { below, xWebhookSecurity, type Problem } from "./operations.ts"
import {
  ASYNC3_HOLDERS,
  checkReference,
  checkSchemeScopes,
  SCOPES_REFERENCE,
  type Async3Checks,
  type SchemeReport,
} from "./security-async3.ts"
import { declaredScopes, isUndefinedScheme, schemeNamed, schemeUse } from "./security-schemes.ts"
import {
  API,
  at,
  BOOLEAN,
  implementation,
  isRedocly,
  lintsXWebhooks,
  nativeRule,
  port,
  REDOCLY_DOCS,
  resolveOptions,
  rootOf,
  rootState,
  selects,
  versionOf,
  type PortRule,
  type Root,
} from "./support.ts"
import type { NativeRuleRequest } from "./types.ts"
import { notDefined, quote } from "../messages.ts"
import { suggestionsFor } from "../suggest.ts"

export const REQUIREMENT = ["oas:SecurityRequirement", "asyncapi:SecurityRequirement"]

interface Messages {
  readonly undefinedScheme: (name: string) => string
  readonly noScopes: (name: string) => string
  readonly undefinedScope: (scope: string, name: string) => string
}

const NATIVE_MESSAGES: Messages = {
  undefinedScheme: (name) => notDefined("Security scheme", name),
  noScopes: (name) => `Security requirement ${quote(name)} lists no scopes`,
  undefinedScope: (scope, name) => notDefined("Scope", scope, `security scheme ${quote(name)}`),
}

const REDOCLY_MESSAGES: Messages = {
  undefinedScheme: (name) => `There is no \`${name}\` security scheme defined.`,
  noScopes: (name) => `The "${name}" security requirement must list at least one scope.`,
  undefinedScope: (scope, name) => `The "${scope}" scope is not defined in the "${name}" security scheme.`,
}

/** What one rule checks on a requirement list. */
export interface Checks extends Async3Checks {
  readonly messages: Messages
}

/** One requirement: the scheme it names and the scopes it lists. */
interface Requirement {
  readonly root: unknown
  readonly name: string
  readonly scopes: unknown
}

const checkScopes = ({ root, name, scopes }: Requirement, checks: Checks, report: (p: Problem) => void): void => {
  const scheme = schemeNamed(root, name)
  if (getProp(scheme, "type") !== "oauth2") return
  const list: unknown[] = Array.isArray(scopes) ? scopes : []
  const reference = checks.redocly ? SCOPES_REFERENCE : {}
  if (checks.requireScopes && list.length === 0) {
    report({ message: checks.messages.noScopes(name), path: [name], onKey: true, ...reference })
    return
  }
  const declared = declaredScopes(root, scheme)
  list.forEach((scope, i) => {
    if (typeof scope === "string" && !declared.includes(scope))
      report({
        message: checks.messages.undefinedScope(scope, name),
        path: [name, i],
        suggest: suggestionsFor(scope, declared),
        ...reference,
      })
  })
}

/** The checks of one requirement object (OpenAPI, AsyncAPI 2): `{ <scheme name>: [<scope>, ...] }`. */
export const checkRequirement = (value: unknown, root: unknown, checks: Checks, report: (p: Problem) => void): void => {
  if (!isObject(value)) return
  for (const [name, scopes] of Object.entries(value)) {
    if (checks.scheme && isUndefinedScheme(root, name))
      report({ message: checks.messages.undefinedScheme(name), path: [name], onKey: true })
    if (checks.scopes) checkScopes({ root, name, scopes }, checks, report)
  }
}

/** The lists a rule owns: the servers' (`server-security-defined`) or every other one. */
export type Lists = "operations" | "servers"

/** The checks for a list: Redocly's scopes rule covers every list, servers included. */
export const checksFor = (checks: Checks, own: boolean, scopesEverywhere: boolean): Checks | undefined => {
  if (own) return checks
  return scopesEverywhere ? { ...checks, scheme: false } : undefined
}

export interface RuleSpec {
  readonly name: string
  readonly lists: Lists
  readonly checks: Checks
  /** Redocly's `security-scopes-defined` checks the scopes of every list. */
  readonly scopesEverywhere: boolean
  readonly xWebhooks: boolean
}

export const checksOf = (request: NativeRuleRequest, scheme: string): Checks => {
  const options = resolveOptions(request, { requireScopes: false }, { requireScopes: BOOLEAN })
  const redocly = isRedocly(request)
  return {
    scheme: selects(request, scheme),
    scopes: selects(request, "scopes"),
    requireScopes: options["requireScopes"] === true,
    redocly,
    messages: redocly ? REDOCLY_MESSAGES : NATIVE_MESSAGES,
  }
}

/** What `operation-security-defined` checks for a request (options checked). */
export const operationSpec = (request: NativeRuleRequest): RuleSpec => {
  const checks = checksOf(request, "scheme")
  return {
    name: "operation-security-defined",
    lists: "operations",
    checks,
    scopesEverywhere: checks.redocly && checks.scopes,
    xWebhooks: lintsXWebhooks(request),
  }
}

/** What `server-security-defined` checks for a request (options checked). */
export const serverSpec = (request: NativeRuleRequest): RuleSpec => {
  const checks = checksOf(request, "server")
  return {
    name: "server-security-defined",
    lists: "servers",
    // Spectral's `asyncApiSecurity` checks the scopes of server requirements; Redocly's scopes rule is
    // operation-security-defined's `scopes` facet, which covers server lists too
    checks: { ...checks, scopes: !checks.redocly, requireScopes: false },
    scopesEverywhere: false,
    xWebhooks: false,
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The tree rule
// ---------------------------------------------------------------------------------------------------------------

type Visit = Visitor<Root>

/** The checks of the lists a node's owner holds: the servers' lists or every other one. */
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

const securityPort = (spec: RuleSpec): PortRule => {
  const visit = requirement(spec)
  const kinds: Record<string, Visit> = {}
  for (const kind of REQUIREMENT) kinds[kind] = visit
  kinds["asyncapi:SecurityScheme"] = inlineItem(spec)
  if (spec.xWebhooks) kinds["oas:Document"] = xWebhooks(spec.checks)
  return port<Root>({ kinds, ref: siteItem(spec), once: false, create: rootState })
}

const securityRule = (spec: RuleSpec): NativeRule =>
  nativeRule(
    spec.name,
    { families: API, documentationUrl: spec.checks.redocly ? `${REDOCLY_DOCS}/oas/security-defined` : null },
    securityPort(spec),
  )

export const operationSecurityDefined = implementation({
  defaults: { requireScopes: false },
  create: (request: NativeRuleRequest): NativeRule => securityRule(operationSpec(request)),
})

export const serverSecurityDefined = implementation({
  create: (request: NativeRuleRequest): NativeRule => securityRule(serverSpec(request)),
})
