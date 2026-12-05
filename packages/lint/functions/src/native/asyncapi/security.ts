// `server-security-defined`: a server's security requirements name defined security schemes. Native behaviour is
// Spectral's `asyncapi-server-security` (undefined schemes, unknown OAuth2 scopes) on every Server, extended to 3.x
// (a scheme `$ref` that does not resolve, inline scopes); the Redocly profile is the server part of Redocly's
// composite `security-defined` (Redocly CLI 2.87.0, MIT), messages and key locations included.

import {
  getProp,
  isPlainObject,
  type JsonObject,
  type ModelNode,
  type NativeRule,
  type NativeRuleContext,
} from "@aspec/lint-core"
import { nativeRule, noOptions, type NativeRuleImplementation, PLAIN } from "../schema/implementation.ts"
import { isRef, resolveRef } from "../schema/resolve.ts"
import { dataOf, specVersionOf } from "../schema/sites.ts"
import { REDOCLY_DOCS } from "../schema/values.ts"
import { notDefined, quoteList, unresolved } from "../messages.ts"

const FAMILIES = ["asyncapi"] as const

const schemesOf = (root: unknown): JsonObject => {
  const schemes = getProp(getProp(root, "components"), "securitySchemes")
  return isPlainObject(schemes) ? schemes : {}
}

const OAUTH2_FLOWS = ["implicit", "password", "clientCredentials", "authorizationCode"]

/** The scopes of an OAuth2 scheme's flows (`scopes` in 2.x, `availableScopes` in 3.x). */
const availableScopes = (scheme: unknown, member: "scopes" | "availableScopes"): string[] => {
  const scopes = new Set<string>()
  for (const flow of OAUTH2_FLOWS) {
    const list = getProp(getProp(getProp(scheme, "flows"), flow), member)
    if (isPlainObject(list)) Object.keys(list).forEach((scope) => scopes.add(scope))
  }
  return [...scopes]
}

/** A scope the scheme's flows do not declare, and the ones they do. */
const scopeMessage = (scope: unknown, available: readonly string[]): string =>
  `${notDefined("Scope", scope, "the security scheme")}; ${available.length === 0 ? "it declares no scopes" : `declared: ${quoteList(available, "and")}`}`

/** Scopes a requirement lists that the OAuth2 scheme's flows do not declare. */
interface ScopeUse {
  readonly scheme: unknown
  readonly scopes: unknown
  readonly at: readonly (string | number)[]
  readonly member: "scopes" | "availableScopes"
}

const checkScopes = (context: NativeRuleContext, { scheme, scopes, at, member }: ScopeUse): void => {
  if (getProp(scheme, "type") !== "oauth2" || !Array.isArray(scopes)) return
  const available = availableScopes(scheme, member)
  scopes.forEach((scope: unknown, index) => {
    if (typeof scope !== "string" || !available.includes(scope))
      context.report({ message: scopeMessage(scope, available), path: [...at, index] })
  })
}

/** 2.x: requirement objects `{ scheme: [scopes] }`. */
const native2 = (node: ModelNode, context: NativeRuleContext, root: unknown): void => {
  const schemes = schemesOf(root)
  const security = getProp(node.value, "security")
  if (!Array.isArray(security)) return
  security.forEach((requirement: unknown, index) => {
    if (!isPlainObject(requirement)) return
    for (const [name, scopes] of Object.entries(requirement)) {
      if (!Object.hasOwn(schemes, name))
        context.report({ message: notDefined("Security scheme", name), path: ["security", index, name] })
      const scheme = resolveRef(root, schemes[name]).value
      checkScopes(context, { scheme, scopes, at: ["security", index, name], member: "scopes" })
    }
  })
}

/** 3.x: security scheme objects or references. */
const native3 = (node: ModelNode, context: NativeRuleContext, root: unknown): void => {
  const security = getProp(node.value, "security")
  if (!Array.isArray(security)) return
  security.forEach((item: unknown, index) => {
    if (isRef(item) && resolveRef(root, item).value === undefined)
      context.report({
        message: unresolved(context.writtenRef?.([...node.path, "security", index])?.ref ?? String(item["$ref"])),
        path: ["security", index],
      })
    else if (!isRef(item))
      checkScopes(context, {
        scheme: item,
        scopes: getProp(item, "scopes"),
        at: ["security", index, "scopes"],
        member: "availableScopes",
      })
  })
}

const SCHEMES_POINTER = "#/components/securitySchemes/"

const pointsToScheme = (pointer: string): boolean => {
  if (!pointer.startsWith(SCHEMES_POINTER)) return false
  const name = pointer.slice(SCHEMES_POINTER.length)
  return name !== "" && !name.includes("/")
}

/** Redocly 2.x: `There is no \`name\` security scheme defined.` on the requirement's key. */
const redocly2 = (node: ModelNode, context: NativeRuleContext, root: unknown): void => {
  const schemes = schemesOf(root)
  const security = getProp(node.value, "security")
  if (!Array.isArray(security)) return
  security.forEach((requirement: unknown, index) => {
    if (!isPlainObject(requirement)) return
    for (const name of Object.keys(requirement))
      if (schemes[name] === undefined || schemes[name] === null)
        context.report({
          message: `There is no \`${name}\` security scheme defined.`,
          path: ["security", index, name],
          onKey: true,
        })
  })
}

/** Redocly 3.x: each `$ref` of the server's security list points to a defined scheme under `#/components`. */
const redocly3 = (node: ModelNode, context: NativeRuleContext, root: unknown): void => {
  const security = getProp(node.value, "security")
  if (!Array.isArray(security)) return
  security.forEach((item: unknown, index) => {
    if (!isRef(item)) return
    const ref = context.writtenRef?.([...node.path, "security", index])?.ref ?? String(item["$ref"])
    const message = redocly3Message(ref, resolveRef(root, item).value !== undefined)
    if (message !== undefined) context.report({ message, path: ["security", index], onKey: true })
  })
}

/** Redocly's message for a server's scheme `$ref` as written: outside `securitySchemes`, or not resolving. */
const redocly3Message = (ref: string, resolves: boolean): string | undefined => {
  const hash = ref.indexOf("#")
  const pointer = hash === -1 ? ref : ref.slice(hash)
  const checked = ref.startsWith("#") || pointer.startsWith("#/components/")
  if (checked && !pointsToScheme(pointer)) return "Security scheme `$ref` must point to `#/components/securitySchemes`."
  return resolves
    ? undefined
    : `There is no \`${pointer.slice(pointer.lastIndexOf("/") + 1)}\` security scheme defined.`
}

const CHECKS = { native: [native2, native3], redocly: [redocly2, redocly3] } as const

export const serverSecurityDefined: NativeRuleImplementation = {
  ...PLAIN,
  families: FAMILIES,
  create: (request): NativeRule<undefined> => {
    // Redocly's composite `security-defined` passes its options (`exceptions`) to every part
    if (request.profile !== "redocly") noOptions("server-security-defined", request.options)
    const [v2, v3] = request.profile === "redocly" ? CHECKS.redocly : CHECKS.native
    // the model visits each server object once (servers have no request or response side)
    return nativeRule<undefined>({
      name: "server-security-defined",
      on: ["asyncapi:Server"],
      families: FAMILIES,
      documentationUrl: `${REDOCLY_DOCS}/async/security-defined`,
      create: () => undefined,
      check(node, context) {
        const check = specVersionOf(context) === "async3" ? v3 : v2
        check(node, context, dataOf(context))
      },
    })
  },
}
