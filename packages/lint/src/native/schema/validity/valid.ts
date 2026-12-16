// `schema-valid`: every schema object is valid against the meta-schema of its dialect (OpenAPI Schema Object: the
// schema is written in the dialect the document or the schema's `$schema` names; AsyncAPI Schema Object: a superset of
// draft 7). Each schema is checked where it is written, as a whole with its nested schemas, by `@api-spec/jv`'s
// validator against the meta-schema; a nested schema is not checked again. One result per invalid member: the first
// error the meta-schema reports at it.

import { SchemaValidator, type ValidationError } from "@api-spec/jv"
import { fromPointer, type JsonObject, type NodeView, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { captureRoot, createRootState, type RootState } from "../../common/support/root.ts"
import { schemaDocument, schemaKinds } from "../support/schema.ts"
import { dialectOf, documentDialect, readsOwnDialect, type Dialect } from "./dialect.ts"

/** One validator for every document: it holds only the meta-schema references below. */
const validator = new SchemaValidator()
const metaReferences = new Map<string, { readonly $ref: string }>()

/** The meta-schema errors of the schema, every error. */
const metaErrors = (schema: JsonObject, dialect: Dialect): readonly ValidationError[] => {
  let reference = metaReferences.get(dialect.uri)
  if (reference === undefined) metaReferences.set(dialect.uri, (reference = { $ref: dialect.uri }))
  const result = validator.check(reference, schema, { dialect: dialect.name, allErrors: true })
  return Array.isArray(result) ? result : []
}

/** The first error at each member, in error order. */
const firstPerMember = (errors: readonly ValidationError[]): ValidationError[] => {
  const seen = new Set<string>()
  return errors.filter((error) => {
    if (seen.has(error.instancePath)) return false
    seen.add(error.instancePath)
    return true
  })
}

/** The reason of an error: the member's name and the meta-schema's wording. */
const reasonOf = (error: ValidationError, path: readonly string[]): string => {
  const member = path.at(-1)
  return member === undefined ? error.message : `${quote(member)} ${error.message}`
}

/** True for a schema nested in another schema where it is written (the outer check covers it). */
const isNested = (node: NodeView): boolean => node.parent()?.kind === node.kind

const visit = (schema: JsonObject, node: NodeView, ctx: RuleContext<RootState>): void => {
  if (node.followed || isNested(node)) return
  const own = readsOwnDialect(node.version) ? schema["$schema"] : undefined
  const dialect = own === undefined ? documentDialect(ctx.state.root, node.version) : dialectOf(own)
  if (dialect === undefined) return
  for (const error of firstPerMember(metaErrors(schema, dialect))) {
    const path = fromPointer(error.instancePath)
    ctx.report({ message: ctx.message("invalid", { dialect: dialect.label, reason: reasonOf(error, path) }), path })
  }
}

export const schemaValid = defineNativeRule<RootState>({
  id: "schema-valid",
  category: "spec",
  families: ["openapi", "asyncapi"],
  recommended: true,
  summary: "Schemas meet the rules of their specification",
  rule: {
    messages: { invalid: "Schema is not a valid {dialect} schema: {reason}" },
    once: false,
    create: createRootState,
    kinds: { Api: captureRoot, ...schemaKinds(visit) },
  },
  examples: [
    {
      kind: "invalid",
      document: schemaDocument("{ type: object, required: name }"),
      messages: ['Schema is not a valid 2020-12 schema: "required" must be array'],
    },
    { kind: "valid", document: schemaDocument("{ type: object, required: [name] }") },
  ],
})
