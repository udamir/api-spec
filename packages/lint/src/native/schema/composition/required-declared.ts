// `schema-required-declared`: every name a schema lists in `required` is a property the schema defines: in its own
// `properties`, in those of its composed branches or of the schema its `$ref` names (a `$ref` with sibling keywords),
// matched by one of its `patternProperties`, or, for a branch of a
// composition, in the properties of the schema it is composed into and of its sibling branches. A required name no
// property defines is usually a typo: the property is then undocumented.

import { getPath, isPlainObject, type JsonObject, type NodeView, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { COMPOSITIONS, definedProperties, requiredNames } from "../support/compose.ts"
import { captureRoot, createRootState, type RootState } from "../../common/support/root.ts"
import { schemaDocument, schemaKinds } from "../support/schema.ts"

/** True when a pattern of `patternProperties` matches the name (a pattern that does not compile matches). */
const matchesPattern = (schema: JsonObject, name: string): boolean => {
  const patterns = schema["patternProperties"]
  if (!isPlainObject(patterns)) return false
  return Object.keys(patterns).some((pattern) => {
    try {
      return new RegExp(pattern, "u").test(name)
    } catch {
      return true
    }
  })
}

/** The schema the node is a composition branch of (written as `…/allOf/0`), if any. */
const composedInto = (root: unknown, node: NodeView): unknown => {
  const path = node.writtenPath
  const keyword = path.at(-2)
  return COMPOSITIONS.some((name) => name === keyword) ? getPath(root, path.slice(0, -2)) : undefined
}

const visit = (schema: JsonObject, node: NodeView, ctx: RuleContext<RootState>): void => {
  const names = requiredNames(schema)
  if (names.length === 0) return
  const root = ctx.state.root
  const defined = definedProperties(root, schema)
  definedProperties(root, composedInto(root, node), defined)
  for (const [index, name] of names.entries())
    if (!defined.has(name) && !matchesPattern(schema, name))
      ctx.report({ message: ctx.message("undeclared", { name: quote(name) }), path: ["required", index] })
}

export const schemaRequiredDeclared = defineNativeRule<RootState>({
  id: "schema-required-declared",
  category: "design",
  families: ["openapi", "asyncapi"],
  recommended: true,
  summary: "Every required property of a schema is one the schema defines",
  rule: {
    messages: { undeclared: 'Required property {name} is not defined in "properties"' },
    create: createRootState,
    kinds: { Api: captureRoot, ...schemaKinds(visit) },
  },
  examples: [
    {
      kind: "invalid",
      document: schemaDocument("{ type: object, required: [nmae], properties: { name: { type: string } } }"),
      messages: ['Required property "nmae" is not defined in "properties"'],
    },
    {
      kind: "valid",
      document: schemaDocument("{ type: object, required: [name], properties: { name: { type: string } } }"),
    },
  ],
})
