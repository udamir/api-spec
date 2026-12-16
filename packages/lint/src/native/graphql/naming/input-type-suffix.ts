// `input-type-suffix`: input object type names end with a suffix (`Input` by default), so input and output types
// with the same shape are told apart by name. An empty suffix accepts every name.

import { defineNativeRule } from "../../catalog/define.ts"
import { loadModules } from "../sdl/modules.ts"
import { onSchema } from "../sdl/rule.ts"
import { reportAt } from "../sdl/schema.ts"

export const inputTypeSuffix = defineNativeRule<undefined, { suffix: string }>({
  id: "input-type-suffix",
  category: "naming",
  families: ["graphapi"],
  load: loadModules,
  recommended: false,
  summary: "Input object type names end with a suffix",
  options: { suffix: { type: "string", default: "Input", summary: "The suffix input object type names end with" } },
  rule: {
    messages: { noSuffix: 'Input type "{name}" does not end with "{suffix}"' },
    ...onSchema((schema, ctx) => {
      const { suffix } = ctx.options
      for (const type of schema.types.values())
        if (type.group === "inputObjects" && !type.name.endsWith(suffix))
          for (const definition of type.definitions)
            reportAt(ctx, schema, definition, ctx.message("noSuffix", { name: type.name, suffix }))
    }),
  },
  examples: [
    {
      kind: "invalid",
      document: "type Query {\n  users(filter: UserFilter): [String]\n}\n\ninput UserFilter {\n  name: String\n}\n",
      messages: ['Input type "UserFilter" does not end with "Input"'],
    },
    {
      kind: "valid",
      document:
        "type Query {\n  users(filter: UserFilterInput): [String]\n}\n\ninput UserFilterInput {\n  name: String\n}\n",
    },
    {
      kind: "valid",
      document: "type Query {\n  users(filter: UserFilter): [String]\n}\n\ninput UserFilter {\n  name: String\n}\n",
      options: { suffix: "Filter" },
    },
  ],
})
