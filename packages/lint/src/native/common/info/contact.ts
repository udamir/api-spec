// `info-contact`: the Info object names a contact for the API (OpenAPI Info Object `contact`, AsyncAPI Info Object
// `contact`).

import { defineNativeRule } from "../../catalog/define.ts"
import { infoDocument, infoMemberRule } from "./info-member.ts"

export const infoContact = defineNativeRule({
  id: "info-contact",
  category: "docs",
  families: ["openapi", "asyncapi"],
  recommended: false,
  summary: "The Info object names a contact for the API",
  rule: infoMemberRule("contact"),
  examples: [
    { kind: "invalid", document: infoDocument("description: d"), messages: ['Info has no "contact"'] },
    { kind: "valid", document: infoDocument("contact: { name: Pets team }") },
  ],
})
