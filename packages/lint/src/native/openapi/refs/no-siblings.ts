// `ref-no-siblings`: a reference in an OpenAPI 2.0 or 3.0 document has no members next to `$ref` (Reference Object:
// "This object cannot be extended with additional properties and any properties added SHALL be ignored"; JSON
// Reference in 2.0 the same): those members look meaningful but are dropped. Every `$ref` site of the kind tree is
// checked (not `$ref` members inside example values, which are data).

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { onObjects } from "../../common/support/visit.ts"

const visit = onObjects((value, node, ctx) => {
  const version = node.version === "oas2" ? "2.0" : "3.0"
  for (const name of Object.keys(value))
    if (name !== "$ref") ctx.report({ message: ctx.message("ignored", { name: quote(name), version }), path: [name] })
})

const KINDS = [
  "oas:Schema",
  "oas:Parameter",
  "oas:Response",
  "oas:Header",
  "oas:Example",
  "oas:RequestBody",
  "oas:Link",
  "oas:Callback",
  "oas:PathItem",
  "oas:SecurityScheme",
  "oas:Items",
]

export const refNoSiblings = defineNativeRule({
  id: "ref-no-siblings",
  category: "refs",
  families: ["openapi"],
  versions: ["oas2", "oas3_0"],
  recommended: true,
  summary: "A reference has no members next to its $ref",
  rule: {
    messages: { ignored: 'Member {name} next to "$ref" is ignored in OpenAPI {version}' },
    kinds: KINDS,
    ref: visit,
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.0.3\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  schemas:\n    Pet: { type: object }\n    Cat: { $ref: '#/components/schemas/Pet', description: A cat }\n",
      messages: ['Member "description" next to "$ref" is ignored in OpenAPI 3.0'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.0.3\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  schemas:\n    Pet: { type: object }\n    Cat: { $ref: '#/components/schemas/Pet' }\n",
    },
  ],
})
