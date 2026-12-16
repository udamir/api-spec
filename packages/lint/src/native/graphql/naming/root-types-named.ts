// `root-types-named`: the root operation types have their default names, `Query`, `Mutation` and `Subscription`
// (GraphQL specification, 3.3.1 Root Operation Types: a schema without a schema definition uses them).

import { defineNativeRule } from "../../catalog/define.ts"
import { loadModules } from "../sdl/modules.ts"
import { onSchema } from "../sdl/rule.ts"
import { DEFAULT_ROOT_NAMES, isSchemaNode, namedTypeOf, reportAt } from "../sdl/schema.ts"

const ROOT_NAMES: ReadonlyMap<string, string> = new Map(Object.entries(DEFAULT_ROOT_NAMES))

export const rootTypesNamed = defineNativeRule({
  id: "root-types-named",
  category: "naming",
  families: ["graphapi"],
  load: loadModules,
  recommended: false,
  summary: "Root operation types have their default names",
  rule: {
    messages: { renamed: 'Root {operation} type is named "{name}" instead of "{expected}"' },
    ...onSchema((schema, ctx) => {
      const operations = schema.document.definitions.filter(isSchemaNode).flatMap((node) => node.operationTypes ?? [])
      for (const { operation, type } of operations) {
        const expected = ROOT_NAMES.get(operation)
        const name = namedTypeOf(type)
        if (expected !== undefined && name !== expected)
          reportAt(ctx, schema, type, ctx.message("renamed", { operation, name, expected }))
      }
    }),
  },
  examples: [
    {
      kind: "invalid",
      document: "schema {\n  query: RootQuery\n}\n\ntype RootQuery {\n  version: String\n}\n",
      messages: ['Root query type is named "RootQuery" instead of "Query"'],
    },
    { kind: "valid", document: "schema {\n  query: Query\n}\n\ntype Query {\n  version: String\n}\n" },
    { kind: "valid", document: "type Query {\n  version: String\n}\n" },
  ],
})
