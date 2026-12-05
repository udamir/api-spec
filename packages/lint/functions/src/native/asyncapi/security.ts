// `server-security-defined`: a server's security requirements name defined security schemes. Native behaviour is
// Spectral's `asyncapi-server-security` (undefined schemes, unknown OAuth2 scopes) on every Server, extended to 3.x
// (a scheme `$ref` that does not resolve, inline scopes); the Redocly profile is the server part of Redocly's
// composite `security-defined` (Redocly CLI 2.87.0, MIT), messages and key locations included.

import {
  defineRule,
  getProp,
  isPlainObject,
  type JsonObject,
  type JsonPath,
  type ModelNode,
  type NativeRule,
  type NativeRuleContext,
  type NodeView,
  type RuleDefinition,
} from "@aspec/lint-core"
import { nativeRule, noOptions, type NativeRuleImplementation, PLAIN } from "../schema/implementation.ts"
import { isRef, resolveRef } from "../schema/resolve.ts"
import { dataOf, specVersionIn, specVersionOf } from "../schema/sites.ts"
import { documentOf } from "../schema/tree-sites.ts"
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

/** Reports below the checked node (a v1 context's or a tree rule context's `report`). */
type Report = (report: { readonly message: string; readonly path: JsonPath; readonly onKey?: boolean }) => void

const checkScopes = (report: Report, { scheme, scopes, at, member }: ScopeUse): void => {
  if (getProp(scheme, "type") !== "oauth2" || !Array.isArray(scopes)) return
  const available = availableScopes(scheme, member)
  scopes.forEach((scope: unknown, index) => {
    if (typeof scope !== "string" || !available.includes(scope))
      report({ message: scopeMessage(scope, available), path: [...at, index] })
  })
}

/** A server's `security` list. */
const securityOf = (server: unknown): readonly unknown[] => {
  const security = getProp(server, "security")
  return Array.isArray(security) ? security : []
}

/** 2.x: requirement objects `{ scheme: [scopes] }`. */
const native2 = (server: unknown, report: Report, root: unknown): void => {
  const schemes = schemesOf(root)
  securityOf(server).forEach((requirement: unknown, index) => {
    if (!isPlainObject(requirement)) return
    for (const [name, scopes] of Object.entries(requirement)) {
      if (!Object.hasOwn(schemes, name))
        report({ message: notDefined("Security scheme", name), path: ["security", index, name] })
      const scheme = resolveRef(root, schemes[name]).value
      checkScopes(report, { scheme, scopes, at: ["security", index, name], member: "scopes" })
    }
  })
}

/** 3.x: the scopes of an inline security scheme object. */
const inlineScopes = (item: unknown, index: number, report: Report): void =>
  checkScopes(report, {
    scheme: item,
    scopes: getProp(item, "scopes"),
    at: ["security", index, "scopes"],
    member: "availableScopes",
  })

/** 3.x: the inline security scheme objects (their scopes). */
const native3Inline = (server: unknown, report: Report): void =>
  securityOf(server).forEach((item: unknown, index) => {
    if (!isRef(item)) inlineScopes(item, index, report)
  })

/** 3.x: a scheme `$ref` that does not resolve (its text as written). */
const native3Ref = (item: unknown, written: string | undefined, root: unknown): string | undefined =>
  resolveRef(root, item).value === undefined ? unresolved(written ?? String(getProp(item, "$ref"))) : undefined

/** 3.x: security scheme objects or references. */
const native3 = (node: ModelNode, context: NativeRuleContext, root: unknown): void => {
  const report: Report = (r) => context.report(r)
  securityOf(node.value).forEach((item: unknown, index) => {
    if (!isRef(item)) return inlineScopes(item, index, report)
    const message = native3Ref(item, context.writtenRef?.([...node.path, "security", index])?.ref, root)
    if (message !== undefined) report({ message, path: ["security", index] })
  })
}

const SCHEMES_POINTER = "#/components/securitySchemes/"

const pointsToScheme = (pointer: string): boolean => {
  if (!pointer.startsWith(SCHEMES_POINTER)) return false
  const name = pointer.slice(SCHEMES_POINTER.length)
  return name !== "" && !name.includes("/")
}

/** Redocly 2.x: `There is no \`name\` security scheme defined.` on the requirement's key. */
const redocly2 = (server: unknown, report: Report, root: unknown): void => {
  const schemes = schemesOf(root)
  securityOf(server).forEach((requirement: unknown, index) => {
    if (!isPlainObject(requirement)) return
    for (const name of Object.keys(requirement))
      if (schemes[name] === undefined || schemes[name] === null)
        report({
          message: `There is no \`${name}\` security scheme defined.`,
          path: ["security", index, name],
          onKey: true,
        })
  })
}

/** Redocly 3.x: each `$ref` of the server's security list points to a defined scheme under `#/components`. */
const redocly3 = (node: ModelNode, context: NativeRuleContext, root: unknown): void =>
  securityOf(node.value).forEach((item: unknown, index) => {
    if (!isRef(item)) return
    const message = redocly3Ref(item, context.writtenRef?.([...node.path, "security", index])?.ref, root)
    if (message !== undefined) context.report({ message, path: ["security", index], onKey: true })
  })

/** Redocly 3.x: the message for one scheme `$ref` (its text as written). */
const redocly3Ref = (item: unknown, written: string | undefined, root: unknown): string | undefined =>
  redocly3Message(written ?? String(getProp(item, "$ref")), resolveRef(root, item).value !== undefined)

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

/** The checks of one profile: the 2.x server, the 3.x server's inline schemes, a 3.x scheme `$ref` (message, onKey). */
interface Profile {
  readonly v2: (server: unknown, report: Report, root: unknown) => void
  readonly v3: (node: ModelNode, context: NativeRuleContext, root: unknown) => void
  readonly inline: (server: unknown, report: Report) => void
  readonly ref: (item: unknown, written: string | undefined, root: unknown) => string | undefined
  readonly onKey: boolean
}

const PROFILES: Readonly<Record<"native" | "redocly", Profile>> = {
  native: { v2: native2, v3: native3, inline: native3Inline, ref: native3Ref, onKey: false },
  redocly: { v2: redocly2, v3: redocly3, inline: () => undefined, ref: redocly3Ref, onKey: true },
}

/** The port's run: the document, read at the first visit. */
interface PortRun {
  root?: unknown
  v3?: boolean
}

const started = (node: NodeView, run: PortRun): PortRun => {
  if (run.root === undefined) {
    run.root = documentOf(node)
    run.v3 = specVersionIn(run.root) === "async3"
  }
  return run
}

/**
 * The tree-rule port: each Server object (servers have no request or response side, so each is visited once), and
 * each scheme `$ref` of a 3.x server's `security` list at its site, where the walk knows the `$ref` as written.
 */
const securityTree = (profile: Profile): RuleDefinition<PortRun> =>
  defineRule<PortRun>({
    id: "server-security-defined",
    severity: "warn",
    once: false,
    create: () => ({}),
    kinds: {
      "asyncapi:Server": (node, ctx) => {
        const { root, v3 } = started(node, ctx.state)
        const report: Report = (r) => ctx.report(r)
        if (v3 === true) profile.inline(node.value, report)
        else profile.v2(node.value, report, root)
      },
      "asyncapi:SecurityScheme": () => undefined,
    },
    ref: (node, ctx) => {
      const server = node.parent()
      if (server?.kind !== "asyncapi:Server" || getProp(server.value, "security") !== node.container) return
      // only 3.x servers list schemes (2.x lists requirement objects)
      const message = profile.ref(node.value, node.ref()?.written, started(node, ctx.state).root)
      if (message !== undefined) ctx.report({ message, ...(profile.onKey ? { onKey: true } : {}) })
    },
  })

const TREES = { native: securityTree(PROFILES.native), redocly: securityTree(PROFILES.redocly) } as const

export const serverSecurityDefined: NativeRuleImplementation = {
  ...PLAIN,
  families: FAMILIES,
  create: (request): NativeRule<undefined> => {
    // Redocly's composite `security-defined` passes its options (`exceptions`) to every part
    if (request.profile !== "redocly") noOptions("server-security-defined", request.options)
    const key = request.profile === "redocly" ? "redocly" : "native"
    const profile = PROFILES[key]
    // the model visits each server object once (servers have no request or response side)
    const rule = nativeRule<undefined>({
      name: "server-security-defined",
      on: ["asyncapi:Server"],
      families: FAMILIES,
      documentationUrl: `${REDOCLY_DOCS}/async/security-defined`,
      create: () => undefined,
      check(node, context) {
        const root = dataOf(context)
        if (specVersionOf(context) === "async3") profile.v3(node, context, root)
        else profile.v2(node.value, (r) => context.report(r), root)
      },
    })
    return { ...rule, tree: TREES[key] }
  },
}
