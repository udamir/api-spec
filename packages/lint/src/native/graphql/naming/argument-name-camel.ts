// `argument-name-camel`: the arguments of fields and of directive definitions have camelCase names, the usual style of
// GraphQL argument names.

import { defineNativeRule } from "../../catalog/define.ts"
import { CASING_NAMES, isCasing } from "../../shared/naming/index.ts"
import { argumentEntries } from "../sdl/members.ts"
import { loadModules } from "../sdl/modules.ts"
import { onSchema } from "../sdl/rule.ts"
import { reportAt } from "../sdl/schema.ts"

export const argumentNameCamel = defineNativeRule({
  id: "argument-name-camel",
  category: "naming",
  families: ["graphapi"],
  load: loadModules,
  recommended: true,
  summary: "Argument names are camelCase",
  rule: {
    messages: { notCamel: `Argument "{name}" of "{owner}" is not ${CASING_NAMES.camel}` },
    ...onSchema((schema, ctx) => {
      for (const argument of argumentEntries(schema))
        if (!isCasing(argument.node.name.value, "camel"))
          reportAt(
            ctx,
            schema,
            argument.node,
            ctx.message("notCamel", { name: argument.node.name.value, owner: argument.owner }),
          )
    }),
  },
  examples: [
    {
      kind: "invalid",
      document: "type Query {\n  users(first_n: Int): [String]\n}\n",
      messages: ['Argument "first_n" of "Query.users" is not camelCase'],
    },
    { kind: "valid", document: "type Query {\n  users(firstN: Int): [String]\n}\n" },
  ],
})
