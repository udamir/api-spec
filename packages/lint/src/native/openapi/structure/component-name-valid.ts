// `component-name-valid`: every component name uses only the allowed characters (OpenAPI 3.x Components Object: "All
// the fixed fields declared above are objects that MUST use keys that match the regular expression
// ^[a-zA-Z0-9\.\-_]+$").

import { isPlainObject } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { noMatch } from "../../catalog/messages.ts"
import { onObjects } from "../../common/support/visit.ts"

const NAME = /^[a-zA-Z0-9.\-_]+$/

const visit = onObjects((value, _node, ctx) => {
  for (const [container, members] of Object.entries(value))
    if (!container.startsWith("x-") && isPlainObject(members))
      for (const name of Object.keys(members))
        if (!NAME.test(name))
          ctx.report({ message: noMatch("Component name", name, NAME.source), path: [container, name] })
})

const document = (name: string): string =>
  `openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  schemas:\n    '${name}': { type: object }\n`

export const componentNameValid = defineNativeRule({
  id: "component-name-valid",
  category: "spec",
  families: ["openapi"],
  versions: ["oas3_0", "oas3_1", "oas3_2"],
  recommended: true,
  summary: "Every component name uses only letters, digits, dots, hyphens and underscores",
  rule: { kinds: { "oas:Components": visit } },
  examples: [
    {
      kind: "invalid",
      document: document("Pet Store"),
      messages: ['Component name "Pet Store" does not match "^[a-zA-Z0-9.\\\\-_]+$"'],
    },
    { kind: "valid", document: document("Pet.Store-v1_a") },
  ],
})
