// `discriminator-property-required`: the property a discriminator names is required (OpenAPI 2.0 Schema Object
// `discriminator`: "The property name used MUST be defined at this schema and it MUST be in the required property
// list"; AsyncAPI Schema Object `discriminator` the same; OpenAPI 3.x Discriminator Object `propertyName`: the
// property that holds the discriminating value, which every payload must carry unless OpenAPI 3.2's `defaultMapping`
// names the schema for payloads without it). Required means listed in `required` of the schema or of one of its
// `allOf` branches, or, for a schema with `oneOf` or `anyOf`, in every one of those branches.

import type { JsonObject, NodeView, RuleContext } from "../../../core/index.ts"
import { getString, isPlainObject } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { branchesOf, requiredNames } from "../support/compose.ts"
import { captureRoot, createRootState, type RootState } from "../../common/support/root.ts"
import { schemaDocument, schemaKinds } from "../support/schema.ts"

/** True when the schema or one of its `allOf` branches lists the name in `required`. */
const requires = (root: unknown, schema: JsonObject, name: string, seen = new Set<object>()): boolean => {
  if (seen.has(schema)) return false
  seen.add(schema)
  return (
    requiredNames(schema).includes(name) ||
    branchesOf(root, schema, "allOf").some((branch) => requires(root, branch, name, seen))
  )
}

/** True when every value valid against the schema has the property. */
const isRequired = (root: unknown, schema: JsonObject, name: string): boolean => {
  if (requires(root, schema, name)) return true
  const alternatives = [...branchesOf(root, schema, "oneOf"), ...branchesOf(root, schema, "anyOf")]
  return alternatives.length > 0 && alternatives.every((branch) => requires(root, branch, name))
}

/** The discriminator's property name and where it is written; undefined without one. */
const discriminatorOf = (schema: JsonObject): { name: string; path: string[] } | undefined => {
  const discriminator = schema["discriminator"]
  if (typeof discriminator === "string") return { name: discriminator, path: ["discriminator"] }
  if (!isPlainObject(discriminator) || discriminator["defaultMapping"] !== undefined) return undefined
  const name = getString(discriminator, "propertyName")
  return name === undefined ? undefined : { name, path: ["discriminator", "propertyName"] }
}

const visit = (schema: JsonObject, _node: NodeView, ctx: RuleContext<RootState>): void => {
  const discriminator = discriminatorOf(schema)
  if (discriminator === undefined || isRequired(ctx.state.root, schema, discriminator.name)) return
  ctx.report({ message: ctx.message("optional", { name: quote(discriminator.name) }), path: discriminator.path })
}

export const discriminatorPropertyRequired = defineNativeRule<RootState>({
  id: "discriminator-property-required",
  category: "spec",
  families: ["openapi", "asyncapi"],
  recommended: true,
  summary: "The property a discriminator names is required",
  rule: {
    messages: { optional: "Discriminator property {name} is not required" },
    create: createRootState,
    kinds: { Api: captureRoot, ...schemaKinds(visit) },
  },
  examples: [
    {
      kind: "invalid",
      document: schemaDocument(
        "{ type: object, discriminator: { propertyName: kind }, properties: { kind: { type: string } } }",
      ),
      messages: ['Discriminator property "kind" is not required'],
    },
    {
      kind: "valid",
      document: schemaDocument(
        "{ type: object, required: [kind], discriminator: { propertyName: kind }, properties: { kind: { type: string } } }",
      ),
    },
  ],
})
