// The security pack's security scheme rules (OWASP API2:2023, broken authentication): HTTP basic, API keys in the
// URL, insecure HTTP schemes, JWT best practice (RFC 8725), refresh tokens, the OAuth password and implicit flows and
// https authentication URLs. Native behaviour: the Spectral OWASP ruleset's checks over every security scheme of
// OpenAPI 2.0 and 3.x (vacuum: 3.x `components` only); HTTP scheme names compared without case (RFC 9110 §11.1).

import { getProp, getString, isObject } from "@aspec/lint-core"
import { quote } from "../messages.ts"
import { BOOLEAN, entriesOf, isOas3, packRule, STRINGS, strings, type CheckInput } from "./support.ts"

const SCHEME = ["oas:SecurityScheme"]

/** A security scheme as messages name it. */
const schemeName = (input: CheckInput): string => `Security scheme ${quote(String(input.node.key))}`

/** The lower-cased HTTP authentication scheme of an OpenAPI 3.x `type: http` scheme, else undefined. */
const httpScheme = (input: CheckInput): string | undefined => {
  const { value } = input.node
  return getString(value, "type") === "http" ? getString(value, "scheme")?.toLowerCase() : undefined
}

export const noHttpBasic = packRule({
  id: "no-http-basic",
  on: SCHEME,
  check: (input) => {
    const oas2Basic = getString(input.node.value, "type") === "basic"
    if (!oas2Basic && httpScheme(input) !== "basic") return
    const message = `${schemeName(input)} uses HTTP basic authentication`
    input.context.report({ message, path: [oas2Basic ? "type" : "scheme"] })
  },
})

export const noApiKeysInUrl = packRule({
  id: "no-api-keys-in-url",
  on: SCHEME,
  check: (input) => {
    const where = getString(input.node.value, "in")
    if (getString(input.node.value, "type") !== "apiKey" || (where !== "query" && where !== "path")) return
    input.context.report({ message: `${schemeName(input)} passes the API key in the ${quote(where)}`, path: ["in"] })
  },
})

export const authInsecureSchemes = packRule({
  id: "auth-insecure-schemes",
  on: SCHEME,
  defaults: { schemes: ["negotiate", "oauth"] },
  checks: { schemes: STRINGS },
  check: (input) => {
    const scheme = httpScheme(input)
    const insecure = strings(input.options["schemes"]).map((name) => name.toLowerCase())
    if (scheme === undefined || !insecure.includes(scheme)) return
    const message = `${schemeName(input)} uses the insecure HTTP scheme ${quote(scheme)}`
    input.context.report({ message, path: ["scheme"] })
  },
})

/** A scheme that issues JWTs: `bearerFormat: JWT` (any case), and with `oauth2` every OAuth 2 scheme. */
const usesJwt = (input: CheckInput): boolean =>
  getString(input.node.value, "bearerFormat")?.toLowerCase() === "jwt" ||
  (input.options["oauth2"] === true && getString(input.node.value, "type") === "oauth2")

export const jwtBestPractices = packRule({
  id: "jwt-best-practices",
  on: SCHEME,
  defaults: { oauth2: true },
  checks: { oauth2: BOOLEAN },
  pins: { vacuum: { oauth2: false } },
  check: (input) => {
    if (!usesJwt(input)) return
    const description = getProp(input.node.value, "description")
    if (typeof description === "string" && description.includes("RFC8725")) return
    const message =
      typeof description === "string" && description !== ""
        ? `${schemeName(input)} does not mention "RFC8725" in its "description"`
        : `${schemeName(input)} has no "description" that mentions "RFC8725"`
    input.context.report({ message, path: ["description"] })
  },
})

/** The OAuth 2 flows of an OpenAPI 3.x scheme. */
const flowsOf = (input: CheckInput): [string, unknown][] =>
  getString(input.node.value, "type") === "oauth2" && isOas3(input.node)
    ? entriesOf(getProp(input.node.value, "flows"))
    : []

export const shortLivedAccessTokens = packRule({
  id: "short-lived-access-tokens",
  on: SCHEME,
  check: (input) => {
    for (const [name, flow] of flowsOf(input)) {
      if (name === "clientCredentials" || !isObject(flow) || getProp(flow, "refreshUrl")) continue
      const message = `OAuth flow ${quote(name)} of security scheme ${quote(String(input.node.key))} has no "refreshUrl"`
      input.context.report({ message, path: ["flows", name, "refreshUrl"] })
    }
  },
})

/** A rule that reports one OAuth flow: OpenAPI 3.x `flows.<name>`, OpenAPI 2.0 `flow: <name>`. */
const flowRule = (id: string, flow: string) =>
  packRule({
    id,
    on: SCHEME,
    check: (input) => {
      const { value } = input.node
      if (getString(value, "type") !== "oauth2") return
      const message = `${schemeName(input)} uses the OAuth ${quote(flow)} flow`
      if (isOas3(input.node)) {
        if (getProp(getProp(value, "flows"), flow) !== undefined)
          input.context.report({ message, path: ["flows", flow] })
      } else if (getString(value, "flow") === flow) input.context.report({ message, path: ["flow"] })
    },
  })

export const oauthNoPasswordFlow = flowRule("oauth-no-password-flow", "password")

export const oauthNoImplicitFlow = flowRule("oauth-no-implicit-flow", "implicit")

const URL_MEMBERS = ["authorizationUrl", "tokenUrl", "refreshUrl"]
const SCHEMED = /^([a-z][a-z0-9+.-]*):/i

/** The authentication URLs of a scheme with their paths: OAuth 2 flow URLs, OpenID Connect's discovery URL. */
const authUrls = (input: CheckInput): [readonly (string | number)[], string][] => {
  const { value } = input.node
  const urls: [readonly (string | number)[], unknown][] = [[["openIdConnectUrl"], getProp(value, "openIdConnectUrl")]]
  for (const [name, flow] of entriesOf(getProp(value, "flows")))
    for (const key of URL_MEMBERS) urls.push([["flows", name, key], getProp(flow, key)])
  for (const key of URL_MEMBERS) urls.push([[key], getProp(value, key)])
  return urls.flatMap(([path, url]) => (typeof url === "string" ? [[path, url] as const] : []))
}

export const authUrlsHttps = packRule({
  id: "auth-urls-https",
  on: SCHEME,
  check: (input) => {
    for (const [path, url] of authUrls(input)) {
      const scheme = SCHEMED.exec(url)?.[1]?.toLowerCase()
      if (scheme === undefined || scheme === "https") continue
      const message = `${schemeName(input)} URL ${quote(url)} does not use https`
      input.context.report({ message, path: [...path] })
    }
  },
})
