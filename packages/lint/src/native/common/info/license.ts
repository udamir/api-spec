// `info-license`: the Info object states the license of the API (OpenAPI Info Object `license`, AsyncAPI Info Object
// `license`).

import { defineNativeRule } from "../../catalog/define.ts"
import { infoDocument, infoMemberRule } from "./info-member.ts"

export const infoLicense = defineNativeRule({
  id: "info-license",
  category: "docs",
  families: ["openapi", "asyncapi"],
  recommended: false,
  summary: "The Info object states the license of the API",
  rule: infoMemberRule("license"),
  examples: [
    { kind: "invalid", document: infoDocument("description: d"), messages: ['Info has no "license"'] },
    { kind: "valid", document: infoDocument("license: { name: MIT }") },
  ],
})
