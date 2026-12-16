// `field-name-camel`: the fields of object, interface and input object types (definitions and extensions; the fields
// of root types are the operations) have camelCase names, the usual style of GraphQL field names.

import { defineNativeRule } from "../../catalog/define.ts"
import { CASING_NAMES, isCasing } from "../../shared/naming/index.ts"
import { fieldEntries } from "../sdl/members.ts"
import { loadModules } from "../sdl/modules.ts"
import { onSchema } from "../sdl/rule.ts"
import { reportAt } from "../sdl/schema.ts"

export const fieldNameCamel = defineNativeRule({
  id: "field-name-camel",
  category: "naming",
  families: ["graphapi"],
  load: loadModules,
  recommended: true,
  summary: "Field names are camelCase",
  rule: {
    messages: { notCamel: `Field "{name}" is not ${CASING_NAMES.camel}` },
    ...onSchema((schema, ctx) => {
      for (const field of fieldEntries(schema))
        if (!isCasing(field.node.name.value, "camel"))
          reportAt(ctx, schema, field.node, ctx.message("notCamel", { name: field.label }))
    }),
  },
  examples: [
    {
      kind: "invalid",
      document: "type Query {\n  user: User\n}\n\ntype User {\n  first_name: String\n}\n",
      messages: ['Field "User.first_name" is not camelCase'],
    },
    { kind: "valid", document: "type Query {\n  user: User\n}\n\ntype User {\n  firstName: String\n}\n" },
  ],
})
