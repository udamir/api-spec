// The security pack's parameter rules as tree rules (v1: `../parameters.ts`): numeric ids, credentials in the URL and
// parameters that take URLs, by the name patterns of the rule's options.

import { getProp, getString, type JsonPath, type NodeView } from "@aspec/lint-core"
import { quote } from "../../messages.ts"
import { deref, hasType, regex } from "../support.ts"
import { documentOf, isOas3, port } from "./support.ts"

const PARAMETER = ["oas:Parameter"]

const nameOf = (node: NodeView): string | undefined => getString(node.value, "name")

/** Where the parameter's type is written: its schema (3.x, or a 2.0 body) or the parameter itself (2.0). */
const typed = (node: NodeView): { readonly value: unknown; readonly path: JsonPath } => {
  const schema = getProp(node.value, "schema")
  if (schema === undefined && !isOas3(node)) return { value: node.value, path: ["type"] }
  const placed = deref(documentOf(node), { value: schema, path: [] })
  return { value: placed.value, path: getString(schema, "$ref") === undefined ? ["schema", "type"] : ["schema"] }
}

export const noNumericIds = port({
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

export const noCredentialsInUrl = port({
  id: "no-credentials-in-url",
  kinds: PARAMETER,
  visit: (node, ctx) => {
    const name = nameOf(node)
    const where = IN_URL[getString(node.value, "in") ?? ""]
    if (name === undefined || where === undefined || !regex(ctx.options["pattern"], "i").test(name)) return
    ctx.report({ message: `${where} parameter ${quote(name)} looks like a credential`, path: ["name"] })
  },
})

export const concerningUrlParameter = port({
  id: "concerning-url-parameter",
  kinds: PARAMETER,
  visit: (node, ctx) => {
    const name = nameOf(node)
    if (name === undefined || !regex(ctx.options["pattern"]).test(name)) return
    const message = `Parameter ${quote(name)} takes a URL; check it against server-side request forgery`
    ctx.report({ message, path: ["name"] })
  },
})
