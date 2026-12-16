// `deprecation-reason-present`: every `@deprecated` usage gives a reason (GraphQL specification, 3.13.3 @deprecated:
// the `reason` argument explains the deprecation and what to use instead). A usage without `reason`, with `null` or
// with a string of only whitespace gives none; the specification's default text is not a reason the author wrote.

import type { GqlDirective, GqlNamed, GqlValue } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { argumentEntries, enumValueEntries, fieldEntries } from "../sdl/members.ts"
import { loadModules } from "../sdl/modules.ts"
import { onSchema } from "../sdl/rule.ts"
import { reportAt } from "../sdl/schema.ts"

/** True for a `reason` that is absent, `null` or a string of only whitespace. */
const noReason = (reason: GqlValue | undefined): boolean =>
  reason === undefined ||
  reason.kind === "NullValue" ||
  (typeof reason.value === "string" && reason.value.trim() === "")

/** The `@deprecated` usage of an element without a reason (undefined when it is not deprecated or gives one). */
const withoutReason = (node: GqlNamed): GqlDirective | undefined =>
  node.directives?.find(
    (directive) =>
      directive.name.value === "deprecated" &&
      noReason(directive.arguments?.find((argument) => argument.name.value === "reason")?.value),
  )

export const deprecationReasonPresent = defineNativeRule({
  id: "deprecation-reason-present",
  category: "docs",
  families: ["graphapi"],
  load: loadModules,
  recommended: true,
  summary: "Deprecations give a reason",
  rule: {
    messages: {
      field: 'Deprecated field "{name}" gives no reason',
      inputField: 'Deprecated input field "{name}" gives no reason',
      argument: 'Deprecated argument "{name}" of "{owner}" gives no reason',
      enumValue: 'Deprecated enum value "{name}" of "{enum}" gives no reason',
    },
    ...onSchema((schema, ctx) => {
      for (const field of fieldEntries(schema)) {
        const usage = withoutReason(field.node)
        if (usage !== undefined)
          reportAt(ctx, schema, usage, ctx.message(field.input ? "inputField" : "field", { name: field.label }))
      }
      for (const argument of argumentEntries(schema)) {
        const usage = withoutReason(argument.node)
        if (usage !== undefined)
          reportAt(
            ctx,
            schema,
            usage,
            ctx.message("argument", { name: argument.node.name.value, owner: argument.owner }),
          )
      }
      for (const value of enumValueEntries(schema)) {
        const usage = withoutReason(value.node)
        if (usage !== undefined)
          reportAt(ctx, schema, usage, ctx.message("enumValue", { name: value.node.name.value, enum: value.type.name }))
      }
    }),
  },
  examples: [
    {
      kind: "invalid",
      document: "type Query {\n  user: User\n}\n\ntype User {\n  name: String\n  fullName: String @deprecated\n}\n",
      messages: ['Deprecated field "User.fullName" gives no reason'],
    },
    {
      kind: "valid",
      document:
        'type Query {\n  user: User\n}\n\ntype User {\n  name: String\n  fullName: String @deprecated(reason: "Use name.")\n}\n',
    },
  ],
})
