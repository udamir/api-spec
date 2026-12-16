// `example-matches-schema`: every example value conforms to the schema it illustrates (Media Type, Parameter and
// Header `example`/`examples`: "The example SHOULD match the specified schema"; Schema Object `example`, OpenAPI 2.0
// Response `examples`). Validated by `@api-spec/jv`'s example engine with aspec lint's native semantics: every written
// example (references followed, `externalValue` skipped), in the API side of its site.

import type { NodeView, RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { exampleProblems, reportExampleProblems } from "../../shared/examples/index.ts"

const visit = (node: NodeView, ctx: RuleContext): void => {
  reportExampleProblems(ctx, exampleProblems(node, ctx), (problem) => problem.message)
}

const document = (example: string): string =>
  `openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  schemas:\n    Age: { type: integer, example: ${example} }\n`

export const exampleMatchesSchema = defineNativeRule({
  id: "example-matches-schema",
  category: "spec",
  families: ["openapi"],
  recommended: true,
  summary: "Every example value conforms to the schema it illustrates",
  rule: {
    kinds: {
      "oas:MediaType": visit,
      "oas:Parameter": visit,
      "oas:Header": visit,
      "oas:Schema": visit,
      "oas:Response": visit,
    },
  },
  examples: [
    { kind: "invalid", document: document("old") },
    { kind: "valid", document: document("3") },
  ],
})
