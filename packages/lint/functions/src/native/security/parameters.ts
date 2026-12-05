// The security pack's parameter rules: numeric ids (OWASP API1:2023, broken object level authorization),
// credentials in the URL (API2:2023) and parameters that take URLs (API7:2023, server-side request forgery). Native
// behaviour: the Spectral OWASP ruleset's name patterns over every parameter of OpenAPI 2.0 and 3.x (Spectral: those
// below `paths`; vacuum: 3.x parameters, `id` suffixes without case).

import { getProp, getString, type JsonPath } from "@aspec/lint-core"
import { quote } from "../messages.ts"
import { BOOLEAN, deref, hasType, isOas3, packRule, PATTERN, regex, rootOf, type CheckInput } from "./support.ts"

const PARAMETER = ["oas:Parameter"]

const nameOf = (input: CheckInput): string | undefined => getString(input.node.value, "name")

const ID = "^id$|(?:_id|Id|-id)$"

/** Where the parameter's type is written: its schema (3.x, or a 2.0 body) or the parameter itself (2.0). */
const typed = (input: CheckInput): { readonly value: unknown; readonly path: JsonPath } => {
  const { node } = input
  const schema = getProp(node.value, "schema")
  if (schema === undefined && !isOas3(node)) return { value: node.value, path: ["type"] }
  const placed = deref(rootOf(input.context), { value: schema, path: [...node.path, "schema"] })
  return { value: placed.value, path: getString(schema, "$ref") === undefined ? ["schema", "type"] : ["schema"] }
}

export const noNumericIds = packRule({
  id: "no-numeric-ids",
  on: PARAMETER,
  defaults: { pattern: ID, ignoreCase: false },
  checks: { pattern: PATTERN, ignoreCase: BOOLEAN },
  pins: { vacuum: { pattern: "id$", ignoreCase: true } },
  check: (input) => {
    const name = nameOf(input)
    const flags = input.options["ignoreCase"] === true ? "i" : ""
    if (name === undefined || !regex(input.options["pattern"], flags).test(name)) return
    const { value, path } = typed(input)
    if (!hasType(value, "integer")) return
    const message = `Parameter ${quote(name)} is an integer; use a random id such as a UUID`
    input.context.report({ message, path })
  },
})

const CREDENTIAL = "client_?secret|token|access_?token|refresh_?token|id_?token|password|secret|api-?key"
const IN_URL: Readonly<Record<string, string>> = { query: "Query", path: "Path" }

export const noCredentialsInUrl = packRule({
  id: "no-credentials-in-url",
  on: PARAMETER,
  defaults: { pattern: CREDENTIAL },
  checks: { pattern: PATTERN },
  check: (input) => {
    const name = nameOf(input)
    const where = IN_URL[getString(input.node.value, "in") ?? ""]
    if (name === undefined || where === undefined || !regex(input.options["pattern"], "i").test(name)) return
    input.context.report({ message: `${where} parameter ${quote(name)} looks like a credential`, path: ["name"] })
  },
})

const URL_NAME = "(?:^(?:callback|redirect)|(?:_url|Url|-url))$"

export const concerningUrlParameter = packRule({
  id: "concerning-url-parameter",
  on: PARAMETER,
  defaults: { pattern: URL_NAME },
  checks: { pattern: PATTERN },
  check: (input) => {
    const name = nameOf(input)
    if (name === undefined || !regex(input.options["pattern"]).test(name)) return
    const message = `Parameter ${quote(name)} takes a URL; check it against server-side request forgery`
    input.context.report({ message, path: ["name"] })
  },
})
