// `example-value-exclusive`: an Example Object gives its value one way (OpenAPI 3.x Example Object: "The value field
// and externalValue field are mutually exclusive"; OpenAPI 3.2 adds: `value` "MUST NOT be present if dataValue or
// serializedValue is present", and `serializedValue` and `externalValue` are mutually exclusive).

import { hasOwn } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { onObjects } from "../../common/support/visit.ts"

const PAIRS: readonly (readonly [string, string, boolean])[] = [
  ["value", "externalValue", false],
  ["value", "dataValue", true],
  ["value", "serializedValue", true],
  ["serializedValue", "externalValue", true],
]

const visit = onObjects((example, node, ctx) => {
  for (const [a, b, since32] of PAIRS)
    if ((!since32 || node.version === "oas3_2") && hasOwn(example, a) && hasOwn(example, b))
      ctx.report({ message: ctx.message("both", { a: quote(a), b: quote(b) }), path: [b] })
})

const document = (example: string): string =>
  `openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  examples:\n    Cat: ${example}\n`

export const exampleValueExclusive = defineNativeRule({
  id: "example-value-exclusive",
  category: "spec",
  families: ["openapi"],
  versions: ["oas3_0", "oas3_1", "oas3_2"],
  recommended: true,
  summary: "An Example object gives its value one way",
  rule: { messages: { both: "Example has both {a} and {b}" }, kinds: { "oas:Example": visit } },
  examples: [
    {
      kind: "invalid",
      document: document("{ value: cat, externalValue: 'https://petstore.io/cat.json' }"),
      messages: ['Example has both "value" and "externalValue"'],
    },
    { kind: "valid", document: document("{ value: cat }") },
  ],
})
