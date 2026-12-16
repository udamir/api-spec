// `info-description`: the Info object describes the API (OpenAPI Info Object `description`, AsyncAPI Info Object
// `description`).

import { defineNativeRule } from "../../catalog/define.ts"
import { infoDocument, infoMemberRule } from "./info-member.ts"

export const infoDescription = defineNativeRule({
  id: "info-description",
  category: "docs",
  families: ["openapi", "asyncapi"],
  recommended: true,
  summary: "The Info object describes the API",
  rule: infoMemberRule("description"),
  examples: [
    { kind: "invalid", document: infoDocument("contact: { name: n }"), messages: ['Info has no "description"'] },
    { kind: "invalid", document: infoDocument("description: ' '"), messages: ['Info has an empty "description"'] },
    { kind: "valid", document: infoDocument("description: Pet store") },
  ],
})
