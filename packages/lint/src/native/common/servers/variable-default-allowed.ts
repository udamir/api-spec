// `server-variable-default-allowed`: the default of a server variable with an `enum` is one of its values (OpenAPI
// Server Variable Object `default`: "If the enum is defined, the value MUST exist in the enum's values"; the AsyncAPI
// Server Variable Object the same).

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { SERVER_VERSIONS, serversDocument } from "./server-url.ts"
import { onObjects } from "../support/visit.ts"

const visit = onObjects((variable, node, ctx) => {
  const { enum: values, default: value } = variable
  if (!Array.isArray(values) || values.length === 0 || value === undefined || values.includes(value)) return
  ctx.report({ message: ctx.message("outside", { value: quote(value), name: quote(node.key) }), path: ["default"] })
})

export const serverVariableDefaultAllowed = defineNativeRule({
  id: "server-variable-default-allowed",
  category: "spec",
  families: ["openapi", "asyncapi"],
  versions: SERVER_VERSIONS,
  recommended: true,
  summary: "The default of a server variable is one of its enum values",
  rule: {
    messages: { outside: 'Default {value} of server variable {name} is not in its "enum"' },
    kinds: { "oas:ServerVariable": visit, "asyncapi:ServerVariable": visit },
  },
  examples: [
    {
      kind: "invalid",
      document: serversDocument(
        "[{ url: 'https://{env}.example.com', variables: { env: { default: dev, enum: [prod] } } }]",
      ),
      messages: ['Default "dev" of server variable "env" is not in its "enum"'],
    },
    {
      kind: "valid",
      document: serversDocument(
        "[{ url: 'https://{env}.example.com', variables: { env: { default: dev, enum: [dev, prod] } } }]",
      ),
    },
  ],
})
