// security-requirement-not-anonymous: no security requirement is an empty object. OpenAPI's Security Requirement
// Object: "To make security optional, an empty security requirement ({}) can be included in the array", so an empty
// requirement lets a client call without credentials.

import { isObject } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"

export const requirementNotAnonymous = defineNativeRule({
  id: "security-requirement-not-anonymous",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "No security requirement is empty, which would allow anonymous access",
  rule: {
    messages: { anonymous: "Security requirement is empty, which allows anonymous access" },
    kinds: ["oas:SecurityRequirement"],
    visit(node, ctx) {
      if (isObject(node.value) && Object.keys(node.value).length === 0)
        ctx.report({ message: ctx.message("anonymous") })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\nsecurity: [{ key: [] }, {}]\npaths: {}\ncomponents:\n  securitySchemes:\n    key: { type: apiKey, name: X-Key, in: header }\n",
      messages: ["Security requirement is empty, which allows anonymous access"],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\nsecurity: [{ key: [] }]\npaths: {}\ncomponents:\n  securitySchemes:\n    key: { type: apiKey, name: X-Key, in: header }\n",
    },
  ],
})
