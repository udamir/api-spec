// `server-variable-enum-non-empty`: a server variable's `enum` lists at least one value (OpenAPI Server Variable Object
// `enum`: "The array MUST NOT be empty" since 3.1, "SHOULD NOT" in 3.0; an empty list allows no substitution).

import { defineNativeRule } from "../../catalog/define.ts"
import { empty, quote } from "../../catalog/messages.ts"
import { SERVER_VERSIONS, serversDocument } from "./server-url.ts"
import { onObjects } from "../support/visit.ts"

const visit = onObjects((value, node, ctx) => {
  const values = value["enum"]
  if (Array.isArray(values) && values.length === 0)
    ctx.report({ message: empty(`Server variable ${quote(node.key)}`, "enum"), path: ["enum"] })
})

export const serverVariableEnumNonEmpty = defineNativeRule({
  id: "server-variable-enum-non-empty",
  category: "spec",
  families: ["openapi", "asyncapi"],
  versions: SERVER_VERSIONS,
  recommended: true,
  summary: "A server variable's enum lists at least one value",
  rule: { kinds: { "oas:ServerVariable": visit, "asyncapi:ServerVariable": visit } },
  examples: [
    {
      kind: "invalid",
      document: serversDocument(
        "[{ url: 'https://{env}.example.com', variables: { env: { default: dev, enum: [] } } }]",
      ),
      messages: ['Server variable "env" has an empty "enum"'],
    },
    {
      kind: "valid",
      document: serversDocument(
        "[{ url: 'https://{env}.example.com', variables: { env: { default: dev, enum: [dev] } } }]",
      ),
    },
  ],
})
