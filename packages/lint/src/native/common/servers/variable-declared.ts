// `server-variable-declared`: every variable a server URL uses is defined in the server's `variables` (OpenAPI Server
// Object `url`: "Variable substitutions will be made when a variable is named in {braces}"; the Server Variable Object
// map holds their values; AsyncAPI 2 `url` and AsyncAPI 3 `host` and `pathname` the same).

import { hasOwn } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { notDefined, quote } from "../../catalog/messages.ts"
import { templateVariables } from "../../shared/paths/index.ts"
import { SERVER_VERSIONS, serverLabel, serverTemplates, serverVariables, serversDocument } from "./server-url.ts"
import { onObjects } from "../support/visit.ts"

const visit = onObjects((value, node, ctx) => {
  const templates = serverTemplates(value, node.version)
  const variables = serverVariables(value)
  const label = `server ${quote(serverLabel(templates))}`
  for (const template of templates)
    for (const name of new Set(templateVariables(template.text)))
      if (!hasOwn(variables, name))
        ctx.report({ message: notDefined("Server variable", name, label), path: [template.member] })
})

export const serverVariableDeclared = defineNativeRule({
  id: "server-variable-declared",
  category: "spec",
  families: ["openapi", "asyncapi"],
  versions: SERVER_VERSIONS,
  recommended: true,
  summary: "Every variable a server URL uses is defined in the server's variables",
  rule: { kinds: { "oas:Server": visit, "asyncapi:Server": visit } },
  examples: [
    {
      kind: "invalid",
      document: serversDocument("[{ url: 'https://{host}/v1' }]"),
      messages: ['Server variable "host" is not defined in server "https://{host}/v1"'],
    },
    {
      kind: "valid",
      document: serversDocument("[{ url: 'https://{host}/v1', variables: { host: { default: api.example.com } } }]"),
    },
  ],
})
