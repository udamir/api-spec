// `type-name-pascal`: every named type the document defines has a PascalCase name (letters and digits, starting with
// an upper-case letter), the usual style of GraphQL type names. Each definition is checked; extensions repeat the name.

import { defineNativeRule } from "../../catalog/define.ts"
import { CASING_NAMES, isCasing } from "../../shared/naming/index.ts"
import { loadModules } from "../sdl/modules.ts"
import { onSchema } from "../sdl/rule.ts"
import { reportAt } from "../sdl/schema.ts"

export const typeNamePascal = defineNativeRule({
  id: "type-name-pascal",
  category: "naming",
  families: ["graphapi"],
  load: loadModules,
  recommended: true,
  summary: "Type names are PascalCase",
  rule: {
    messages: { notPascal: `Type "{name}" is not ${CASING_NAMES.pascal}` },
    ...onSchema((schema, ctx) => {
      for (const type of schema.types.values())
        for (const definition of type.definitions)
          if (!isCasing(type.name, "pascal"))
            reportAt(ctx, schema, definition, ctx.message("notPascal", { name: type.name }))
    }),
  },
  examples: [
    {
      kind: "invalid",
      document: "type Query {\n  user: user_profile\n}\n\ntype user_profile {\n  id: ID!\n}\n",
      messages: ['Type "user_profile" is not PascalCase'],
    },
    { kind: "valid", document: "type Query {\n  user: UserProfile\n}\n\ntype UserProfile {\n  id: ID!\n}\n" },
  ],
})
