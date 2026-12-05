// AsyncAPI 3 security lists: each item is a Security Scheme (or a `$ref` to one) with the scopes it needs. A `$ref`
// must point into `components.securitySchemes`; an OAuth2 scheme's scopes must be among its flows' available scopes.
// Redocly's `security-defined` and `security-scopes-defined` (async3) and the native checks share this.

import { getProp, type JsonPath, type ModelNode, type NativeReport, type NativeRuleContext } from "@aspec/lint-core"
import { declaredScopes, schemeUses, type SchemeUse } from "./security-schemes.ts"
import { documentNode, REDOCLY_DOCS } from "./support.ts"
import { notDefined, quote } from "../messages.ts"
import { suggestionsFor } from "../suggest.ts"

/** The holders of AsyncAPI 3 security lists. */
export const ASYNC3_HOLDERS = ["asyncapi:Operation", "asyncapi:OperationTrait", "asyncapi:Server"]

export interface Async3Checks {
  /** `$ref`s point into `components.securitySchemes` (and, under Redocly, resolve). */
  readonly scheme: boolean
  readonly scopes: boolean
  readonly requireScopes: boolean
  readonly redocly: boolean
}

const SCHEMES = "#/components/securitySchemes/"

const pointsToScheme = (pointer: string): boolean => {
  if (!pointer.startsWith(SCHEMES)) return false
  const name = pointer.slice(SCHEMES.length)
  return name !== "" && !name.includes("/")
}

/** Redocly's `security-scopes-defined` links its own page. */
export const SCOPES_REFERENCE = { documentationUrl: `${REDOCLY_DOCS}/common/security-scopes-defined` }

type Extra = Pick<NativeReport, "suggest" | "documentationUrl">

export type SchemeReport = (message: string, path: JsonPath, onKey?: boolean, extra?: Extra) => void

/** Redocly's check of a `$ref` item: where it points (when local or into components) and that it resolves. */
export const checkReference = (use: SchemeUse, written: string, checks: Async3Checks, report: SchemeReport): void => {
  const hash = written.indexOf("#")
  const pointer = hash < 0 ? written : written.slice(hash)
  const checked = written.startsWith("#") || pointer.startsWith("#/components/")
  if (checked && !pointsToScheme(pointer)) {
    const message = checks.redocly
      ? "Security scheme `$ref` must point to `#/components/securitySchemes`."
      : `Reference ${quote(written)} does not point into "#/components/securitySchemes"`
    report(message, use.path, true)
    return
  }
  if (checks.redocly && use.scheme == null)
    report(`There is no \`${pointer.slice(pointer.lastIndexOf("/") + 1)}\` security scheme defined.`, use.path, true)
}

export const checkSchemeScopes = (use: SchemeUse, root: unknown, checks: Async3Checks, report: SchemeReport): void => {
  const scheme = use.scheme
  if (getProp(scheme, "type") !== "oauth2") return
  const scopes = getProp(scheme, "scopes")
  const list: unknown[] = Array.isArray(scopes) ? scopes : []
  if (checks.requireScopes && list.length === 0) {
    const message = checks.redocly
      ? "The security scheme must list at least one scope."
      : "Security scheme lists no scopes"
    report(message, use.schemePath, true, checks.redocly ? SCOPES_REFERENCE : {})
    return
  }
  const available = declaredScopes(root, scheme)
  list.forEach((scope, i) => {
    if (typeof scope !== "string" || available.includes(scope)) return
    const message = checks.redocly
      ? `The "${scope}" scope is not defined in the available scopes of the security scheme flows.`
      : notDefined("Scope", scope, "the flows of the security scheme")
    report(message, [...use.schemePath, "scopes", i], false, {
      suggest: suggestionsFor(scope, available),
      ...(checks.redocly ? SCOPES_REFERENCE : {}),
    })
  })
}

/** The checks of a node's AsyncAPI 3 security list. */
export const checkSchemeList = (node: ModelNode, context: NativeRuleContext, checks: Async3Checks): void => {
  const root = context.root
  const at = documentNode(node)
  const report: SchemeReport = (message, path, onKey, extra) =>
    context.report({ message, at, path, ...(onKey ? { onKey } : {}), ...extra })
  for (const use of schemeUses(node, root)) {
    if (checks.scheme && use.ref !== undefined)
      checkReference(use, context.writtenRef?.(use.path)?.ref ?? use.ref, checks, report)
    if (checks.scopes) checkSchemeScopes(use, root, checks, report)
  }
}
