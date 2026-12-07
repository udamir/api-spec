// The security pack's security scheme rules (OWASP API2:2023, broken authentication): HTTP basic, API keys in the
// URL, insecure HTTP schemes, JWT best practice (RFC 8725), refresh tokens, the OAuth password and implicit flows and
// https authentication URLs. Native behaviour: the Spectral OWASP ruleset's checks over every security scheme of
// OpenAPI 2.0 and 3.x (vacuum: 3.x `components` only); HTTP scheme names compared without case (RFC 9110 §11.1).

import { getProp, getString, isObject, type JsonPath, type NodeView } from "../../../core/index.ts"
import { quote } from "../messages.ts"
import { BOOLEAN, entriesOf, isOas3, packRule, port, STRINGS, strings } from "./support.ts"

const SCHEME = ["oas:SecurityScheme"]

/** A security scheme as messages name it. */
const schemeName = (node: NodeView): string => `Security scheme ${quote(String(node.key))}`

/** The lower-cased HTTP authentication scheme of an OpenAPI 3.x `type: http` scheme, else undefined. */
const httpScheme = (value: unknown): string | undefined =>
  getString(value, "type") === "http" ? getString(value, "scheme")?.toLowerCase() : undefined

const noHttpBasicTree = port({
  id: "no-http-basic",
  kinds: SCHEME,
  visit: (node, ctx) => {
    const oas2Basic = getString(node.value, "type") === "basic"
    if (!oas2Basic && httpScheme(node.value) !== "basic") return
    ctx.report({ message: `${schemeName(node)} uses HTTP basic authentication`, path: [oas2Basic ? "type" : "scheme"] })
  },
})

const noApiKeysInUrlTree = port({
  id: "no-api-keys-in-url",
  kinds: SCHEME,
  visit: (node, ctx) => {
    const where = getString(node.value, "in")
    if (getString(node.value, "type") !== "apiKey" || (where !== "query" && where !== "path")) return
    ctx.report({ message: `${schemeName(node)} passes the API key in the ${quote(where)}`, path: ["in"] })
  },
})

const authInsecureSchemesTree = port({
  id: "auth-insecure-schemes",
  kinds: SCHEME,
  visit: (node, ctx) => {
    const scheme = httpScheme(node.value)
    if (scheme === undefined) return
    if (!strings(ctx.options["schemes"]).some((name) => name.toLowerCase() === scheme)) return
    ctx.report({ message: `${schemeName(node)} uses the insecure HTTP scheme ${quote(scheme)}`, path: ["scheme"] })
  },
})

const jwtBestPracticesTree = port({
  id: "jwt-best-practices",
  kinds: SCHEME,
  visit: (node, ctx) => {
    const { value } = node
    const jwt =
      getString(value, "bearerFormat")?.toLowerCase() === "jwt" ||
      (ctx.options["oauth2"] === true && getString(value, "type") === "oauth2")
    if (!jwt) return
    const description = getProp(value, "description")
    if (typeof description === "string" && description.includes("RFC8725")) return
    const message =
      typeof description === "string" && description !== ""
        ? `${schemeName(node)} does not mention "RFC8725" in its "description"`
        : `${schemeName(node)} has no "description" that mentions "RFC8725"`
    ctx.report({ message, path: ["description"] })
  },
})

const shortLivedAccessTokensTree = port({
  id: "short-lived-access-tokens",
  kinds: SCHEME,
  visit: (node, ctx) => {
    if (getString(node.value, "type") !== "oauth2" || !isOas3(node)) return
    for (const [name, flow] of entriesOf(getProp(node.value, "flows"))) {
      if (name === "clientCredentials" || !isObject(flow) || getProp(flow, "refreshUrl")) continue
      const message = `OAuth flow ${quote(name)} of security scheme ${quote(String(node.key))} has no "refreshUrl"`
      ctx.report({ message, path: ["flows", name, "refreshUrl"] })
    }
  },
})

/** A rule that reports one OAuth flow: OpenAPI 3.x `flows.<name>`, OpenAPI 2.0 `flow: <name>`. */
const flowRule = (id: string, flow: string) =>
  port({
    id,
    kinds: SCHEME,
    visit: (node, ctx) => {
      const { value } = node
      if (getString(value, "type") !== "oauth2") return
      const message = `${schemeName(node)} uses the OAuth ${quote(flow)} flow`
      if (isOas3(node)) {
        if (getProp(getProp(value, "flows"), flow) !== undefined) ctx.report({ message, path: ["flows", flow] })
      } else if (getString(value, "flow") === flow) ctx.report({ message, path: ["flow"] })
    },
  })

const oauthNoPasswordFlowTree = flowRule("oauth-no-password-flow", "password")

const oauthNoImplicitFlowTree = flowRule("oauth-no-implicit-flow", "implicit")

const URL_MEMBERS = ["authorizationUrl", "tokenUrl", "refreshUrl"]
const SCHEMED = /^([a-z][a-z0-9+.-]*):/i

/** The authentication URLs of a scheme with their paths: OAuth 2 flow URLs, OpenID Connect's discovery URL. */
const authUrls = (value: unknown): (readonly [JsonPath, string])[] => {
  const urls: (readonly [JsonPath, unknown])[] = [[["openIdConnectUrl"], getProp(value, "openIdConnectUrl")]]
  for (const [name, flow] of entriesOf(getProp(value, "flows")))
    for (const key of URL_MEMBERS) urls.push([["flows", name, key], getProp(flow, key)])
  for (const key of URL_MEMBERS) urls.push([[key], getProp(value, key)])
  return urls.flatMap(([path, url]) => (typeof url === "string" ? [[path, url] as const] : []))
}

const authUrlsHttpsTree = port({
  id: "auth-urls-https",
  kinds: SCHEME,
  visit: (node, ctx) => {
    for (const [path, url] of authUrls(node.value)) {
      const scheme = SCHEMED.exec(url)?.[1]?.toLowerCase()
      if (scheme === undefined || scheme === "https") continue
      ctx.report({ message: `${schemeName(node)} URL ${quote(url)} does not use https`, path })
    }
  },
})

// ---------------------------------------------------------------------------------------------------------------
// The rules: each tree rule with its options
// ---------------------------------------------------------------------------------------------------------------

export const noHttpBasic = packRule(noHttpBasicTree)

export const noApiKeysInUrl = packRule(noApiKeysInUrlTree)

export const authInsecureSchemes = packRule(authInsecureSchemesTree, {
  defaults: { schemes: ["negotiate", "oauth"] },
  checks: { schemes: STRINGS },
})

export const jwtBestPractices = packRule(jwtBestPracticesTree, {
  defaults: { oauth2: true },
  checks: { oauth2: BOOLEAN },
  pins: { vacuum: { oauth2: false } },
})

export const shortLivedAccessTokens = packRule(shortLivedAccessTokensTree)

export const oauthNoPasswordFlow = packRule(oauthNoPasswordFlowTree)

export const oauthNoImplicitFlow = packRule(oauthNoImplicitFlowTree)

export const authUrlsHttps = packRule(authUrlsHttpsTree)
