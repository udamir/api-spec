// `server-url-present`: an OpenAPI 3.x document declares its servers (OpenAPI Object `servers`: "If the servers
// field is not provided, or is an empty array, the default value would be a Server Object with a url value of /",
// which rarely is where the API runs).

import { getProp, type NodeView, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { missing } from "../../catalog/messages.ts"
import { pathsDocument } from "../support/operation.ts"

const visit = (node: NodeView, ctx: RuleContext): void => {
  const servers = getProp(node.value, "servers")
  if (!Array.isArray(servers) || servers.length === 0) ctx.report({ message: missing("API", "servers") })
}

export const serverUrlPresent = defineNativeRule({
  id: "server-url-present",
  category: "docs",
  families: ["openapi"],
  versions: ["oas3_0", "oas3_1", "oas3_2"],
  recommended: true,
  summary: "The API declares its servers",
  rule: { kinds: { Api: visit } },
  examples: [
    { kind: "invalid", document: pathsDocument("  /pets: {}\n"), messages: ['API has no "servers"'] },
    {
      kind: "valid",
      document: pathsDocument("  /pets: {}\n", "3.1.0", "servers: [{ url: 'https://api.example.org' }]\n"),
    },
  ],
})
