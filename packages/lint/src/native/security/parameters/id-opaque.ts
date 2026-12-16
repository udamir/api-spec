// parameter-id-opaque: no path or query parameter identifies a resource by a number. Sequential numeric identifiers let
// a client guess other objects' identifiers and try them; opaque identifiers (UUIDs, random strings) do not. A
// parameter is an identifier by its name (`id`, `petId`, `pet_id`) and numeric by its schema's `type` (`integer` or
// `number`).

import { getString } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { allows, parameterSchema } from "../support/schemas.ts"
import { looksLikeIdentifier } from "./names.ts"

const LOCATIONS: ReadonlySet<string> = new Set(["path", "query"])

export const idOpaque = defineNativeRule({
  id: "parameter-id-opaque",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "Identifiers in paths and queries are not numeric",
  rule: {
    messages: { numeric: "Parameter {name} is a numeric identifier, which is easy to enumerate" },
    kinds: ["oas:Parameter"],
    visit(node, ctx) {
      const name = getString(node.value, "name")
      const location = getString(node.value, "in")
      if (name === undefined || location === undefined || !LOCATIONS.has(location) || !looksLikeIdentifier(name)) return
      const schema = parameterSchema(node.parent("oas:Document")?.value, node.value)
      if (allows(schema, "integer") || allows(schema, "number"))
        ctx.report({ message: ctx.message("numeric", { name: quote(name) }) })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets/{petId}:\n    get:\n      parameters: [{ name: petId, in: path, required: true, schema: { type: integer, format: int64 } }]\n      responses: { '200': { description: ok } }\n",
      messages: ['Parameter "petId" is a numeric identifier, which is easy to enumerate'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets/{petId}:\n    get:\n      parameters: [{ name: petId, in: path, required: true, schema: { type: string, format: uuid } }]\n      responses: { '200': { description: ok } }\n",
    },
  ],
})
