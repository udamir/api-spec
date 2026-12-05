// `no-empty-servers`, `no-server-example.com` and `no-server-trailing-slash`. Chapter 15: no-empty-servers common;
// no-server-example.com Spectral's scope (the API's own servers, OpenAPI 2.0's `host`) with a `hosts` option
// (Redocly's alias pins localhost); no-server-trailing-slash Redocly's scope (every Server object, `scope: all`).

import { getProp, hasOwn, isObject, type ModelNode, type NativeRule, type NativeRuleContext } from "@aspec/lint-core"
import { objectRule, xWebhookServers, type ObjectCheck } from "./operations.ts"
import { ownerOf } from "./tag-lists.ts"
import {
  API,
  implementation,
  isRedocly,
  nativeRule,
  oneOf,
  OPENAPI,
  REDOCLY_DOCS,
  resolveOptions,
  STRINGS,
  strings,
  versionOf,
} from "./support.ts"
import type { NativeRuleRequest } from "./types.ts"
import { empty, missing, quote } from "../messages.ts"

const SERVER = ["oas:Server", "asyncapi:Server"]
const DOCUMENT = ["oas:Document", "asyncapi:Document"]

// ---------------------------------------------------------------------------------------------------------------
// no-empty-servers
// ---------------------------------------------------------------------------------------------------------------

const redoclyEmpty = (node: ModelNode, context: NativeRuleContext): void => {
  if (!isObject(node.value) || versionOf(node) === "oas2") return
  if (!hasOwn(node.value, "servers"))
    context.report({ message: "Servers must be present.", path: ["openapi"], onKey: true })
  else {
    const servers = getProp(node.value, "servers")
    if (!Array.isArray(servers) || servers.length === 0)
      context.report({ message: "Servers must be a non-empty array.", path: ["servers"], onKey: true })
  }
}

const isEmpty = (servers: unknown, asyncapi: boolean): boolean =>
  asyncapi ? !isObject(servers) || Object.keys(servers).length === 0 : !Array.isArray(servers) || servers.length === 0

const nativeEmpty = (node: ModelNode, context: NativeRuleContext): void => {
  if (!isObject(node.value) || versionOf(node) === "oas2") return
  const asyncapi = node.kind === "asyncapi:Document"
  if (!hasOwn(node.value, "servers"))
    context.report({ message: missing("API", "servers"), path: ["servers"], onKey: true })
  else if (isEmpty(getProp(node.value, "servers"), asyncapi))
    context.report({ message: empty("API", "servers"), path: ["servers"], onKey: true })
}

export const noEmptyServers = implementation({
  create: (request: NativeRuleRequest): NativeRule => {
    resolveOptions(request, {}, {})
    const redocly = isRedocly(request)
    return nativeRule("no-empty-servers", {
      on: redocly ? ["oas:Document"] : DOCUMENT,
      families: redocly ? OPENAPI : API,
      documentationUrl: redocly ? `${REDOCLY_DOCS}/oas/no-empty-servers` : null,
      check: redocly ? redoclyEmpty : nativeEmpty,
    })
  },
})

// ---------------------------------------------------------------------------------------------------------------
// Server URLs
// ---------------------------------------------------------------------------------------------------------------

/** The members of a server that hold its URL: `url`, AsyncAPI 3's `host` and `pathname`. */
const urlMembers = (node: ModelNode): readonly string[] =>
  node.kind === "asyncapi:Server" && versionOf(node) === "async3" ? ["host", "pathname"] : ["url"]

/** The API's own servers: the document's `servers` (not those of paths, operations, links or components). */
const isRootServer = (node: ModelNode): boolean => ownerOf(node)?.kind.endsWith(":Document") === true

/** A check of each URL member of a server and of OpenAPI 2.0's `host`. */
const urlRule = (
  name: string,
  scope: "root" | "all",
  check: (url: string, member: string) => string | undefined,
): NativeRule =>
  nativeRule(name, {
    on: [...SERVER, "oas:Document"],
    families: API,
    check: (node, context) => {
      const document = node.kind === "oas:Document"
      if (document ? versionOf(node) !== "oas2" : scope === "root" && !isRootServer(node)) return
      for (const member of document ? ["host"] : urlMembers(node)) {
        const url = getProp(node.value, member)
        const message = typeof url === "string" ? check(url, member) : undefined
        if (message !== undefined) context.report({ message, path: [member] })
      }
    },
  })

/** A server URL member as a message names it: `Server URL`, `Server "host"`. */
const urlSubject = (member: string): string => `Server ${member === "url" ? "URL" : member}`

const escape = (text: string): string => text.replace(/[\\^$*+?.()|[\]{}]/g, "\\$&")

/** Redocly's host pattern with the given hosts: the host or a subdomain, followed by a path, port or query. */
const hostPattern = (hosts: readonly string[]): RegExp =>
  new RegExp(`^(.*[/.])?(${hosts.map(escape).join("|")})([/:?].*|$)`)

const REDOCLY_HOSTS = hostPattern(["example.com", "localhost"])

const redoclyExample: ObjectCheck = (server, report) => {
  const url = getProp(server, "url")
  if (typeof url === "string" && REDOCLY_HOSTS.test(url))
    report({ message: "Server `url` should not point to example.com or localhost.", path: ["url"] })
}

export const noServerExampleCom = implementation({
  defaults: { hosts: ["example.com"] },
  pins: { spectral: { hosts: ["example.com"] }, redocly: { hosts: ["example.com", "localhost"] } },
  create: (request: NativeRuleRequest): NativeRule => {
    const options = resolveOptions(request, { hosts: ["example.com"] }, { hosts: STRINGS })
    if (isRedocly(request))
      return objectRule(request, {
        name: "no-server-example.com",
        on: ["oas:Server"],
        families: OPENAPI,
        documentationUrl: `${REDOCLY_DOCS}/oas/no-server-example-com`,
        check: redoclyExample,
        xWebhooks: xWebhookServers,
      })
    const pattern = hostPattern(strings(options["hosts"]))
    return urlRule("no-server-example.com", "root", (url, member) => {
      const host = pattern.exec(url)?.[2]
      return host === undefined ? undefined : `${urlSubject(member)} ${quote(url)} points to ${quote(host)}`
    })
  },
})

const redoclyTrailing: ObjectCheck = (server, report) => {
  const url = getProp(server, "url")
  if (typeof url === "string" && url.endsWith("/") && url !== "/")
    report({ message: "Server `url` should not have a trailing slash.", path: ["url"] })
}

export const noServerTrailingSlash = implementation({
  defaults: { scope: "all" },
  pins: { spectral: { scope: "root" }, redocly: { scope: "all" }, vacuum: { scope: "root" } },
  create: (request: NativeRuleRequest): NativeRule => {
    const options = resolveOptions(request, { scope: "all" }, { scope: oneOf("root", "all") })
    if (isRedocly(request))
      return objectRule(request, {
        name: "no-server-trailing-slash",
        on: ["oas:Server"],
        families: OPENAPI,
        documentationUrl: `${REDOCLY_DOCS}/oas/no-server-trailing-slash`,
        check: redoclyTrailing,
        xWebhooks: xWebhookServers,
      })
    return urlRule("no-server-trailing-slash", options["scope"] === "root" ? "root" : "all", (url, member) =>
      url.endsWith("/") && url !== "/" ? `${urlSubject(member)} ${quote(url)} ends with a slash` : undefined,
    )
  },
})
