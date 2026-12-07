// `no-empty-servers`, `no-server-example.com` and `no-server-trailing-slash`. Chapter 15: no-empty-servers common;
// no-server-example.com Spectral's scope (the API's own servers, OpenAPI 2.0's `host`) with a `hosts` option
// (Redocly's alias pins localhost); no-server-trailing-slash Redocly's scope (every Server object, `scope: all`).
// Class C tree rules: the document's version, the server's list owner.

import { getProp, hasOwn, isObject, type NativeRule, type NodeView, type RuleContext } from "../../../core/index.ts"
import { objectPort, xWebhookServers, type ObjectCheck, type Problem } from "./operations.ts"
import {
  API,
  implementation,
  isRedocly,
  nativeRule,
  oneOf,
  OPENAPI,
  ownerOf,
  port,
  REDOCLY_DOCS,
  resolveOptions,
  STRINGS,
  strings,
  versionOf,
  type SpecVersion,
} from "./support.ts"
import type { NativeRuleRequest } from "./types.ts"
import { empty, missing, quote } from "../messages.ts"

const SERVER = ["oas:Server", "asyncapi:Server"]
const DOCUMENT = ["oas:Document", "asyncapi:Document"]

// ---------------------------------------------------------------------------------------------------------------
// no-empty-servers
// ---------------------------------------------------------------------------------------------------------------

/** A server check's view of a node: its kind, its document's version, its value. */
export interface ServerNode {
  readonly kind: string
  readonly version: SpecVersion
  readonly value: unknown
}

type Report = (problem: Problem) => void

export const redoclyEmpty = (node: ServerNode, report: Report): void => {
  if (!isObject(node.value) || node.version === "oas2") return
  if (!hasOwn(node.value, "servers")) report({ message: "Servers must be present.", path: ["openapi"], onKey: true })
  else {
    const servers = getProp(node.value, "servers")
    if (!Array.isArray(servers) || servers.length === 0)
      report({ message: "Servers must be a non-empty array.", path: ["servers"], onKey: true })
  }
}

const isEmpty = (servers: unknown, asyncapi: boolean): boolean =>
  asyncapi ? !isObject(servers) || Object.keys(servers).length === 0 : !Array.isArray(servers) || servers.length === 0

export const nativeEmpty = (node: ServerNode, report: Report): void => {
  if (!isObject(node.value) || node.version === "oas2") return
  const asyncapi = node.kind === "asyncapi:Document"
  if (!hasOwn(node.value, "servers")) report({ message: missing("API", "servers"), path: ["servers"], onKey: true })
  else if (isEmpty(getProp(node.value, "servers"), asyncapi))
    report({ message: empty("API", "servers"), path: ["servers"], onKey: true })
}

/** A visited node as a server check sees it. */
const serverNode = (node: NodeView): ServerNode => ({ kind: node.kind, version: versionOf(node), value: node.value })

export const noEmptyServers = implementation({
  create: (request: NativeRuleRequest): NativeRule => {
    resolveOptions(request, {}, {})
    const redocly = isRedocly(request)
    const check = redocly ? redoclyEmpty : nativeEmpty
    const tree = port({
      kinds: redocly ? ["oas:Document"] : DOCUMENT,
      visit: (node, ctx) => check(serverNode(node), (problem) => ctx.report(problem)),
    })
    const documentationUrl = redocly ? `${REDOCLY_DOCS}/oas/no-empty-servers` : null
    return nativeRule("no-empty-servers", { families: redocly ? OPENAPI : API, documentationUrl }, tree)
  },
})

// ---------------------------------------------------------------------------------------------------------------
// Server URLs
// ---------------------------------------------------------------------------------------------------------------

/** The members of a server that hold its URL: `url`, AsyncAPI 3's `host` and `pathname`. */
const urlMembers = (node: ServerNode): readonly string[] =>
  node.kind === "asyncapi:Server" && node.version === "async3" ? ["host", "pathname"] : ["url"]

/** A check of a server URL member's value: its message, if any. */
export type UrlCheck = (url: string, member: string) => string | undefined

/** What `checkUrls` checks: every server or the API's own, with a check of each URL member. */
export interface UrlRule {
  readonly scope: "root" | "all"
  readonly check: UrlCheck
}

/**
 * A check of each URL member of a server and of OpenAPI 2.0's `host`; `rootServer` tells whether the server is one of
 * the API's own servers (the document's `servers`, not those of paths, operations, links or components).
 */
export const checkUrls = (node: ServerNode, rule: UrlRule, rootServer: () => boolean, report: Report): void => {
  const { scope, check } = rule
  const document = node.kind === "oas:Document"
  if (document ? node.version !== "oas2" : scope === "root" && !rootServer()) return
  for (const member of document ? ["host"] : urlMembers(node)) {
    const url = getProp(node.value, member)
    const message = typeof url === "string" ? check(url, member) : undefined
    if (message !== undefined) report({ message, path: [member] })
  }
}

export const URL_KINDS = [...SERVER, "oas:Document"]

/** A check of each URL member of a server and of OpenAPI 2.0's `host`. */
const urlRule = (name: string, scope: "root" | "all", check: UrlCheck): NativeRule =>
  nativeRule(
    name,
    { families: API },
    port({
      kinds: URL_KINDS,
      once: scope === "all",
      visit: (node: NodeView, ctx: RuleContext) =>
        checkUrls(
          serverNode(node),
          { scope, check },
          () => ownerOf(node)?.kind.endsWith(":Document") === true,
          (problem) => ctx.report(problem),
        ),
    }),
  )

/** Redocly's check of every Server object (and the `x-webhooks` servers under its vendor facet). */
const redoclyServers = (request: NativeRuleRequest, name: string, docs: string, check: ObjectCheck): NativeRule =>
  nativeRule(
    name,
    { families: OPENAPI, documentationUrl: `${REDOCLY_DOCS}/oas/${docs}` },
    objectPort(request, { kinds: ["oas:Server"], check, xWebhooks: xWebhookServers }),
  )

/** A server URL member as a message names it: `Server URL`, `Server "host"`. */
const urlSubject = (member: string): string => `Server ${member === "url" ? "URL" : member}`

const escape = (text: string): string => text.replace(/[\\^$*+?.()|[\]{}]/g, "\\$&")

/** Redocly's host pattern with the given hosts: the host or a subdomain, followed by a path, port or query. */
const hostPattern = (hosts: readonly string[]): RegExp =>
  new RegExp(`^(.*[/.])?(${hosts.map(escape).join("|")})([/:?].*|$)`)

const REDOCLY_HOSTS = hostPattern(["example.com", "localhost"])

export const redoclyExample: ObjectCheck = (server, report) => {
  const url = getProp(server, "url")
  if (typeof url === "string" && REDOCLY_HOSTS.test(url))
    report({ message: "Server `url` should not point to example.com or localhost.", path: ["url"] })
}

/** The native check of `no-server-example.com` with its options (checked by the caller). */
export const exampleCheck = (options: Readonly<Record<string, unknown>>): UrlCheck => {
  const pattern = hostPattern(strings(options["hosts"]))
  return (url, member) => {
    const host = pattern.exec(url)?.[2]
    return host === undefined ? undefined : `${urlSubject(member)} ${quote(url)} points to ${quote(host)}`
  }
}

/** The options of `no-server-example.com` (checked). */
export const exampleOptions = (request: NativeRuleRequest): Readonly<Record<string, unknown>> =>
  resolveOptions(request, { hosts: ["example.com"] }, { hosts: STRINGS })

export const noServerExampleCom = implementation({
  defaults: { hosts: ["example.com"] },
  pins: { spectral: { hosts: ["example.com"] }, redocly: { hosts: ["example.com", "localhost"] } },
  create: (request: NativeRuleRequest): NativeRule => {
    const options = exampleOptions(request)
    if (isRedocly(request))
      return redoclyServers(request, "no-server-example.com", "no-server-example-com", redoclyExample)
    return urlRule("no-server-example.com", "root", exampleCheck(options))
  },
})

/** The native check of `no-server-trailing-slash`. */
export const trailingCheck: UrlCheck = (url, member) =>
  url.endsWith("/") && url !== "/" ? `${urlSubject(member)} ${quote(url)} ends with a slash` : undefined

/** The `scope` of `no-server-trailing-slash` (checked). */
export const trailingScope = (request: NativeRuleRequest): "root" | "all" =>
  resolveOptions(request, { scope: "all" }, { scope: oneOf("root", "all") })["scope"] === "root" ? "root" : "all"

export const redoclyTrailing: ObjectCheck = (server, report) => {
  const url = getProp(server, "url")
  if (typeof url === "string" && url.endsWith("/") && url !== "/")
    report({ message: "Server `url` should not have a trailing slash.", path: ["url"] })
}

export const noServerTrailingSlash = implementation({
  defaults: { scope: "all" },
  pins: { spectral: { scope: "root" }, redocly: { scope: "all" }, vacuum: { scope: "root" } },
  create: (request: NativeRuleRequest): NativeRule => {
    const scope = trailingScope(request)
    if (isRedocly(request))
      return redoclyServers(request, "no-server-trailing-slash", "no-server-trailing-slash", redoclyTrailing)
    return urlRule("no-server-trailing-slash", scope, trailingCheck)
  },
})
