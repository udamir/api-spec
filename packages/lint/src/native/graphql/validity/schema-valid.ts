// `schema-valid`: the schema meets the type-system rules of the GraphQL specification (3 Type System, the validation
// of each type, directive and the schema): graphql-js's SDL validation of the document, then, when the SDL is
// valid, the validation of the schema built from it. Each problem is one result at the first node it names, worded as
// one sentence without a trailing period.

import { errorMessage } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { loadModules, MODULES, type SchemaProblem } from "../sdl/modules.ts"
import { onSchema } from "../sdl/rule.ts"
import { reportAt, type SchemaView } from "../sdl/schema.ts"

/** The problems of the schema; a syntax tree the library rejects is one. */
const problemsOf = (schema: SchemaView): readonly SchemaProblem[] => {
  try {
    return MODULES.validate(schema.document)
  } catch (error) {
    return [{ message: errorMessage(error) }]
  }
}

/** A validation text as one line and one sentence: sentences joined with semicolons, no trailing period. */
export const wording = (message: string): string =>
  message
    .trim()
    .replaceAll(/\s*\n\s*/g, " ")
    .replace(/\.$/, "")
    .replaceAll(/[.!?] +([A-Z])/g, (_, letter: string) => `; ${letter.toLowerCase()}`)

export const schemaValid = defineNativeRule({
  id: "schema-valid",
  category: "spec",
  families: ["graphapi"],
  load: loadModules,
  recommended: true,
  summary: "Schemas meet the rules of their specification",
  rule: {
    ...onSchema((schema, ctx) => {
      for (const problem of problemsOf(schema)) {
        const message = wording(problem.message)
        const node = problem.nodes?.[0]
        if (node === undefined) ctx.report({ message })
        else reportAt(ctx, schema, node, message)
      }
    }),
  },
  examples: [
    {
      kind: "invalid",
      document: "type Query {\n  user: Usr\n}\n\ntype User {\n  name: String\n}\n",
      messages: ['Unknown type "Usr"; did you mean "User"?'],
    },
    {
      kind: "invalid",
      document:
        "type Query {\n  node: Node\n}\n\ninterface Node {\n  id: ID!\n}\n\ntype User implements Node {\n  name: String\n}\n",
      messages: ["Interface field Node.id expected but User does not provide it"],
    },
    { kind: "valid", document: "type Query {\n  user: User\n}\n\ntype User {\n  name: String\n}\n" },
  ],
})
