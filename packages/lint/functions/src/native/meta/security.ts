// `operation-security-defined` and `server-security-defined`: security requirements name schemes the document
// defines, and OAuth2 scopes the scheme declares. Chapter 15: operation-security-defined merged (the `scheme` and
// `scopes` facets, `requireScopes`), server-security-defined Spectral's check of AsyncAPI server requirements (with
// scopes). Redocly's profile: `security-defined` (its `scheme` and `server` facets) and `security-scopes-defined`
// (every requirement list, servers included).

import { getProp, isObject, type ModelNode, type NativeRule, type NativeRuleContext } from "@aspec/lint-core"
import { below, xWebhookSecurity, type Problem } from "./operations.ts"
import { ASYNC3_HOLDERS, checkSchemeList, SCOPES_REFERENCE, type Async3Checks } from "./security-async3.ts"
import { declaredScopes, isServerSecurity, isUndefinedScheme, schemeNamed } from "./security-schemes.ts"
import {
  API,
  BOOLEAN,
  implementation,
  isRedocly,
  lintsXWebhooks,
  nativeRule,
  REDOCLY_DOCS,
  resolveOptions,
  selects,
  versionOf,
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

const ownsList = (node: ModelNode, lists: Lists): boolean =>
  (node.kind === "asyncapi:Server" || isServerSecurity(node)) === (lists === "servers")

const checkXWebhooks = (node: ModelNode, context: NativeRuleContext, checks: Checks): void => {
  for (const { value, path } of xWebhookSecurity(node))
    checkRequirement(value, context.root, checks, (problem) => context.report(below(path, problem)))
}

export interface RuleSpec {
  readonly name: string
  readonly lists: Lists
  readonly checks: Checks
  /** Redocly's `security-scopes-defined` checks the scopes of every list. */
  readonly scopesEverywhere: boolean
  readonly xWebhooks: boolean
}

const securityRule = (spec: RuleSpec): NativeRule =>
  nativeRule(spec.name, {
    on: [...REQUIREMENT, ...ASYNC3_HOLDERS, ...(spec.xWebhooks ? ["oas:Document"] : [])],
    families: API,
    documentationUrl: spec.checks.redocly ? `${REDOCLY_DOCS}/oas/security-defined` : null,
    check: (node, context) => {
      if (node.kind === "oas:Document") {
        checkXWebhooks(node, context, spec.checks)
        return
      }
      const checks = checksFor(spec.checks, ownsList(node, spec.lists), spec.scopesEverywhere)
      if (checks === undefined) return
      if (!REQUIREMENT.includes(node.kind)) {
        if (versionOf(node) === "async3") checkSchemeList(node, context, checks)
        return
      }
      checkRequirement(node.value, context.root, checks, (problem) => context.report(problem))
    },
  })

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

export const operationSecurityDefined = implementation({
  defaults: { requireScopes: false },
  create: (request: NativeRuleRequest): NativeRule => securityRule(operationSpec(request)),
})

export const serverSecurityDefined = implementation({
  create: (request: NativeRuleRequest): NativeRule => securityRule(serverSpec(request)),
})
