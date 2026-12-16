// `id-field-present`: every object type other than the root operation types has an identifying field (`id` by
// default), so clients can refetch and cache its objects. The fields of the type's definitions and extensions count.

import { defineNativeRule } from "../../catalog/define.ts"
import { loadModules } from "../sdl/modules.ts"
import { onSchema } from "../sdl/rule.ts"
import { reportAt } from "../sdl/schema.ts"

export const idFieldPresent = defineNativeRule<undefined, { name: string }>({
  id: "id-field-present",
  category: "design",
  families: ["graphapi"],
  load: loadModules,
  recommended: false,
  summary: "Object types have an identifying field",
  options: { name: { type: "string", default: "id", summary: "The name of the identifying field" } },
  rule: {
    messages: { missing: 'Object type "{type}" has no "{name}" field' },
    ...onSchema((schema, ctx) => {
      const { name } = ctx.options
      for (const type of schema.types.values()) {
        const [first] = type.definitions
        if (type.group !== "objects" || type.root !== undefined || first === undefined) continue
        const nodes = [...type.definitions, ...type.extensions]
        if (!nodes.some((node) => node.fields?.some((field) => field.name.value === name)))
          reportAt(ctx, schema, first, ctx.message("missing", { type: type.name, name }))
      }
    }),
  },
  examples: [
    {
      kind: "invalid",
      document: "type Query {\n  user: User\n}\n\ntype User {\n  name: String\n}\n",
      messages: ['Object type "User" has no "id" field'],
    },
    { kind: "valid", document: "type Query {\n  user: User\n}\n\ntype User {\n  id: ID!\n  name: String\n}\n" },
    {
      kind: "valid",
      document: "type Query {\n  user: User\n}\n\ntype User {\n  uuid: ID!\n}\n",
      options: { name: "uuid" },
    },
  ],
})
