// The security pack's parameter rules: numeric ids (OWASP API1:2023, broken object level authorization),
// credentials in the URL (API2:2023) and parameters that take URLs (API7:2023, server-side request forgery). Native
// behaviour: the Spectral OWASP ruleset's name patterns over every parameter of OpenAPI 2.0 and 3.x (Spectral: those
// below `paths`; vacuum: 3.x parameters, `id` suffixes without case).

import { getProp, getString, type JsonPath, type NodeView } from "../../../core/index.ts"
import { quote } from "../messages.ts"
import { BOOLEAN, deref, documentOf, hasType, isOas3, packRule, PATTERN, port, regex } from "./support.ts"

const PARAMETER = ["oas:Parameter"]

const nameOf = (node: NodeView): string | undefined => getString(node.value, "name")

/** Where the parameter's type is written: its schema (3.x, or a 2.0 body) or the parameter itself (2.0). */
const typed = (node: NodeView): { readonly value: unknown; readonly path: JsonPath } => {
  const schema = getProp(node.value, "schema")
  if (schema === undefined && !isOas3(node)) return { value: node.value, path: ["type"] }
  const placed = deref(documentOf(node), { value: schema, path: [] })
  return { value: placed.value, path: getString(schema, "$ref") === undefined ? ["schema", "type"] : ["schema"] }
}

const noNumericIdsTree = port({
  id: "no-numeric-ids",
  kinds: PARAMETER,
  visit: (node, ctx) => {
    const name = nameOf(node)
    const flags = ctx.options["ignoreCase"] === true ? "i" : ""
    if (name === undefined || !regex(ctx.options["pattern"], flags).test(name)) return
    const { value, path } = typed(node)
    if (!hasType(value, "integer")) return
    ctx.report({ message: `Parameter ${quote(name)} is an integer; use a random id such as a UUID`, path })
  },
})

const IN_URL: Readonly<Record<string, string>> = { query: "Query", path: "Path" }

const noCredentialsInUrlTree = port({
  id: "no-credentials-in-url",
  kinds: PARAMETER,
  visit: (node, ctx) => {
    const name = nameOf(node)
    const where = IN_URL[getString(node.value, "in") ?? ""]
    if (name === undefined || where === undefined || !regex(ctx.options["pattern"], "i").test(name)) return
    ctx.report({ message: `${where} parameter ${quote(name)} looks like a credential`, path: ["name"] })
  },
})

const concerningUrlParameterTree = port({
  id: "concerning-url-parameter",
  kinds: PARAMETER,
  visit: (node, ctx) => {
    const name = nameOf(node)
    if (name === undefined || !regex(ctx.options["pattern"]).test(name)) return
    const message = `Parameter ${quote(name)} takes a URL; check it against server-side request forgery`
    ctx.report({ message, path: ["name"] })
  },
})

// ---------------------------------------------------------------------------------------------------------------
// The rules: each tree rule with its options
// ---------------------------------------------------------------------------------------------------------------

export const noNumericIds = packRule(noNumericIdsTree, {
  defaults: { pattern: "^id$|(?:_id|Id|-id)$", ignoreCase: false },
  checks: { pattern: PATTERN, ignoreCase: BOOLEAN },
  pins: { vacuum: { pattern: "id$", ignoreCase: true } },
})

const CREDENTIAL = "client_?secret|token|access_?token|refresh_?token|id_?token|password|secret|api-?key"

export const noCredentialsInUrl = packRule(noCredentialsInUrlTree, {
  defaults: { pattern: CREDENTIAL },
  checks: { pattern: PATTERN },
})

export const concerningUrlParameter = packRule(concerningUrlParameterTree, {
  defaults: { pattern: "(?:^(?:callback|redirect)|(?:_url|Url|-url))$" },
  checks: { pattern: PATTERN },
})
