// `field-no-type-prefix`: a field's name does not start with the name of its type (`User.userName`): the type already
// says whose field it is. Names are compared by words (case-insensitive), so `Pet.petrol` does not repeat `Pet`.

import { defineNativeRule } from "../../catalog/define.ts"
import { words } from "../../shared/naming/index.ts"
import { fieldEntries } from "../sdl/members.ts"
import { loadModules } from "../sdl/modules.ts"
import { onSchema } from "../sdl/rule.ts"
import { reportAt } from "../sdl/schema.ts"

const lowerWords = (name: string): string[] => words(name).map((word) => word.toLowerCase())

/** True when the field's words start with every word of the type's name. */
const repeatsType = (field: string, type: string): boolean => {
  const prefix = lowerWords(type)
  const name = lowerWords(field)
  return prefix.length > 0 && prefix.every((word, index) => name[index] === word)
}

export const fieldNoTypePrefix = defineNativeRule({
  id: "field-no-type-prefix",
  category: "naming",
  families: ["graphapi"],
  load: loadModules,
  recommended: true,
  summary: "Field names do not repeat the name of their type",
  rule: {
    messages: { repeats: 'Field "{field}" repeats its type name "{type}"' },
    ...onSchema((schema, ctx) => {
      for (const field of fieldEntries(schema))
        if (repeatsType(field.node.name.value, field.type.name))
          reportAt(
            ctx,
            schema,
            field.node,
            ctx.message("repeats", { field: field.node.name.value, type: field.type.name }),
          )
    }),
  },
  examples: [
    {
      kind: "invalid",
      document: "type Query {\n  user: User\n}\n\ntype User {\n  userName: String\n}\n",
      messages: ['Field "userName" repeats its type name "User"'],
    },
    { kind: "valid", document: "type Query {\n  user: User\n}\n\ntype User {\n  name: String\n}\n" },
  ],
})
