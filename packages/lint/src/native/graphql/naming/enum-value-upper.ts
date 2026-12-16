// `enum-value-upper`: enum values are UPPER_SNAKE_CASE (upper-case words of letters and digits joined by `_`), the
// style the GraphQL specification uses for its own enum values (3.9 Enums).

import { defineNativeRule } from "../../catalog/define.ts"
import { CASING_NAMES, isCasing } from "../../shared/naming/index.ts"
import { enumValueEntries } from "../sdl/members.ts"
import { loadModules } from "../sdl/modules.ts"
import { onSchema } from "../sdl/rule.ts"
import { reportAt } from "../sdl/schema.ts"

export const enumValueUpper = defineNativeRule({
  id: "enum-value-upper",
  category: "naming",
  families: ["graphapi"],
  load: loadModules,
  recommended: true,
  summary: "Enum values are UPPER_SNAKE_CASE",
  rule: {
    messages: { notUpper: `Enum value "{name}" of "{enum}" is not ${CASING_NAMES["upper-snake"]}` },
    ...onSchema((schema, ctx) => {
      for (const value of enumValueEntries(schema))
        if (!isCasing(value.node.name.value, "upper-snake"))
          reportAt(
            ctx,
            schema,
            value.node,
            ctx.message("notUpper", { name: value.node.name.value, enum: value.type.name }),
          )
    }),
  },
  examples: [
    {
      kind: "invalid",
      document: "type Query {\n  status: Status\n}\n\nenum Status {\n  ACTIVE\n  onHold\n}\n",
      messages: ['Enum value "onHold" of "Status" is not UPPER_SNAKE_CASE'],
    },
    { kind: "valid", document: "type Query {\n  status: Status\n}\n\nenum Status {\n  ACTIVE\n  ON_HOLD\n}\n" },
  ],
})
