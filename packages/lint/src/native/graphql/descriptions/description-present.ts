// `description-present`: the schema's elements of the configured kinds have a description (GraphQL specification,
// 3.2 Descriptions): a description that is absent or only whitespace counts as none. Types are checked at their
// definitions (extensions cannot have a description); fields, arguments and enum values wherever they are written.

import { defineNativeRule } from "../../catalog/define.ts"
import { argumentEntries, enumValueEntries, fieldEntries } from "../sdl/members.ts"
import { loadModules } from "../sdl/modules.ts"
import { onSchema } from "../sdl/rule.ts"
import { reportAt, type SchemaView, type TypeGroup } from "../sdl/schema.ts"
import type { GqlNamed, RuleContext } from "../../../core/index.ts"

/** The kinds of elements the rule can check. */
const KINDS = ["types", "fields", "arguments", "enumValues", "directives"] as const

type Options = { kinds: readonly string[] }

/** The message id of a type definition by its group. */
const TYPE_MESSAGES: Readonly<Record<TypeGroup, string>> = {
  objects: "object",
  interfaces: "interface",
  unions: "union",
  scalars: "scalar",
  enums: "enum",
  inputObjects: "input",
}

const described = (node: GqlNamed): boolean => node.description !== undefined && node.description.value.trim() !== ""

type Context = RuleContext<undefined, Options>

/** Reports an element without a description: the message id and its arguments. */
const missing = (
  ctx: Context,
  schema: SchemaView,
  node: GqlNamed,
  [id, args]: [string, Record<string, string>],
): void => reportAt(ctx, schema, node, ctx.message(id, args))

const CHECKS: Readonly<Record<(typeof KINDS)[number], (schema: SchemaView, ctx: Context) => void>> = {
  types(schema, ctx) {
    for (const type of schema.types.values())
      for (const node of type.definitions)
        if (!described(node)) missing(ctx, schema, node, [TYPE_MESSAGES[type.group], { name: type.name }])
  },
  fields(schema, ctx) {
    for (const { node, input, label } of fieldEntries(schema))
      if (!described(node)) missing(ctx, schema, node, [input ? "inputField" : "field", { name: label }])
  },
  arguments(schema, ctx) {
    for (const { node, owner } of argumentEntries(schema))
      if (!described(node)) missing(ctx, schema, node, ["argument", { name: node.name.value, owner }])
  },
  enumValues(schema, ctx) {
    for (const { node, type } of enumValueEntries(schema))
      if (!described(node)) missing(ctx, schema, node, ["enumValue", { name: node.name.value, enum: type.name }])
  },
  directives(schema, ctx) {
    for (const node of schema.directives)
      if (!described(node)) missing(ctx, schema, node, ["directive", { name: node.name.value }])
  },
}

export const descriptionPresent = defineNativeRule<undefined, Options>({
  id: "description-present",
  category: "docs",
  families: ["graphapi"],
  load: loadModules,
  recommended: true,
  summary: "Schema elements have a description",
  options: {
    kinds: {
      type: "string-list",
      default: ["types", "fields"],
      summary: "The kinds of elements that need a description",
      values: KINDS,
    },
  },
  rule: {
    messages: {
      object: 'Object type "{name}" has no description',
      interface: 'Interface type "{name}" has no description',
      union: 'Union type "{name}" has no description',
      scalar: 'Scalar type "{name}" has no description',
      enum: 'Enum type "{name}" has no description',
      input: 'Input object type "{name}" has no description',
      field: 'Field "{name}" has no description',
      inputField: 'Input field "{name}" has no description',
      argument: 'Argument "{name}" of "{owner}" has no description',
      enumValue: 'Enum value "{name}" of "{enum}" has no description',
      directive: 'Directive "@{name}" has no description',
    },
    ...onSchema<Options>((schema, ctx) => {
      for (const kind of KINDS) if (ctx.options.kinds.includes(kind)) CHECKS[kind](schema, ctx)
    }),
  },
  examples: [
    {
      kind: "invalid",
      document:
        '"""The entry points."""\ntype Query {\n  "The signed-in user."\n  me: User\n}\n\ntype User {\n  name: String\n}\n',
      messages: ['Object type "User" has no description', 'Field "User.name" has no description'],
    },
    {
      kind: "valid",
      document:
        '"""The entry points."""\ntype Query {\n  "The signed-in user."\n  me: User\n}\n\n"A person."\ntype User {\n  "The full name."\n  name: String\n}\n',
    },
    {
      kind: "invalid",
      document: '"The entry points."\ntype Query {\n  "Users."\n  users(first: Int): [String]\n}\n',
      options: { kinds: ["arguments"] },
      messages: ['Argument "first" of "Query.users" has no description'],
    },
  ],
})
