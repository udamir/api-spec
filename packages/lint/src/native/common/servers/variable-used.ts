// `server-variable-used`: every variable a server defines appears in its URL (a variable no URL names substitutes
// nothing).

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import {
  SERVER_VERSIONS,
  serverLabel,
  serverTemplates,
  serverVariables,
  serversDocument,
  usedVariables,
} from "./server-url.ts"
import { onObjects } from "../support/visit.ts"

const visit = onObjects((value, node, ctx) => {
  const templates = serverTemplates(value, node.version)
  const used = usedVariables(templates)
  for (const name of Object.keys(serverVariables(value)))
    if (!used.has(name))
      ctx.report({
        message: ctx.message("unused", { name: quote(name), server: quote(serverLabel(templates)) }),
        path: ["variables", name],
      })
})

export const serverVariableUsed = defineNativeRule({
  id: "server-variable-used",
  category: "design",
  families: ["openapi", "asyncapi"],
  versions: SERVER_VERSIONS,
  recommended: true,
  summary: "Every variable a server defines appears in its URL",
  rule: {
    messages: { unused: "Server variable {name} is not used in server {server}" },
    kinds: { "oas:Server": visit, "asyncapi:Server": visit },
  },
  examples: [
    {
      kind: "invalid",
      document: serversDocument("[{ url: 'https://api.example.com', variables: { port: { default: '443' } } }]"),
      messages: ['Server variable "port" is not used in server "https://api.example.com"'],
    },
    {
      kind: "valid",
      document: serversDocument("[{ url: 'https://api.example.com:{port}', variables: { port: { default: '443' } } }]"),
    },
  ],
})
