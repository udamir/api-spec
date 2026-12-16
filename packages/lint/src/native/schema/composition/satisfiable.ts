// `schema-composition-satisfiable`: the schemas an `allOf` combines can all hold for one value: their declared types
// overlap (with the schema's own type; an integer is a number) and, where several of them list allowed values
// (`enum`, `const`), those lists share a value. A value valid against `allOf` must be valid against every branch.

import { equal } from "@api-spec/jv"
import type { JsonObject, NodeView, RuleContext } from "../../../core/index.ts"
import { hasOwn } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { branchesOf } from "../support/compose.ts"
import { captureRoot, createRootState, type RootState } from "../../common/support/root.ts"
import { declaredTypes, schemaDocument, schemaKinds } from "../support/schema.ts"

/** The types both sets allow (an integer is a number). */
const intersectTypes = (a: ReadonlySet<string>, b: ReadonlySet<string>): Set<string> => {
  const both = new Set<string>()
  for (const [one, other] of [
    [a, b],
    [b, a],
  ] as const)
    for (const type of one) if (other.has(type) || (type === "integer" && other.has("number"))) both.add(type)
  return both
}

/** The values the schema allows by `enum` or `const`; undefined when it lists none. */
const allowedValues = (schema: JsonObject): readonly unknown[] | undefined => {
  if (hasOwn(schema, "const")) return [schema["const"]]
  const values = schema["enum"]
  return Array.isArray(values) ? values : undefined
}

/** Why no value satisfies every schema, or undefined when one may. */
const conflict = (schemas: readonly JsonObject[]): string | undefined => {
  let types: Set<string> | undefined
  let values: readonly unknown[] | undefined
  for (const schema of schemas) {
    const declared = declaredTypes(schema)
    if (declared !== undefined) types = types === undefined ? declared : intersectTypes(types, declared)
    const allowed = allowedValues(schema)
    if (allowed !== undefined)
      values = values === undefined ? allowed : values.filter((value) => allowed.some((item) => equal(item, value)))
  }
  if (types?.size === 0) return "their types do not overlap"
  if (values?.length === 0) return "their allowed values share no value"
  return undefined
}

const visit = (schema: JsonObject, _node: NodeView, ctx: RuleContext<RootState>): void => {
  const branches = branchesOf(ctx.state.root, schema, "allOf")
  if (branches.length === 0) return
  const reason = conflict([schema, ...branches])
  if (reason !== undefined) ctx.report({ message: ctx.message("unsatisfiable", { reason }), path: ["allOf"] })
}

export const schemaCompositionSatisfiable = defineNativeRule<RootState>({
  id: "schema-composition-satisfiable",
  category: "design",
  families: ["openapi", "asyncapi"],
  recommended: false,
  summary: "The schemas an allOf combines can all hold for one value",
  rule: {
    messages: { unsatisfiable: '"allOf" combines schemas no value can satisfy: {reason}' },
    create: createRootState,
    kinds: { Api: captureRoot, ...schemaKinds(visit) },
  },
  examples: [
    {
      kind: "invalid",
      document: schemaDocument("{ allOf: [{ type: string }, { type: integer }] }"),
      messages: ['"allOf" combines schemas no value can satisfy: their types do not overlap'],
    },
    { kind: "valid", document: schemaDocument("{ allOf: [{ type: number }, { type: integer, minimum: 1 }] }") },
  ],
})
