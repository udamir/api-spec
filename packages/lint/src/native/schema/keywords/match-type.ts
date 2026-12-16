// `schema-keywords-match-type`: a schema with `type` has no keyword that only constrains values of other types (JSON
// Schema Validation: each validation keyword applies to instances of one type and "otherwise" holds, so `minLength`
// on an integer schema constrains nothing).

import { defineNativeRule } from "../../catalog/define.ts"
import { quoteList } from "../../catalog/messages.ts"
import { declaredTypes, schemaDocument, schemaKinds } from "../support/schema.ts"

/** The type each type-specific keyword constrains. */
const KEYWORD_TYPES: Readonly<Record<string, string>> = {
  minLength: "string",
  maxLength: "string",
  pattern: "string",
  contentEncoding: "string",
  contentMediaType: "string",
  minimum: "number",
  maximum: "number",
  exclusiveMinimum: "number",
  exclusiveMaximum: "number",
  multipleOf: "number",
  items: "array",
  additionalItems: "array",
  prefixItems: "array",
  minItems: "array",
  maxItems: "array",
  uniqueItems: "array",
  contains: "array",
  minContains: "array",
  maxContains: "array",
  unevaluatedItems: "array",
  properties: "object",
  patternProperties: "object",
  additionalProperties: "object",
  required: "object",
  minProperties: "object",
  maxProperties: "object",
  propertyNames: "object",
  dependentRequired: "object",
  dependentSchemas: "object",
  dependencies: "object",
  unevaluatedProperties: "object",
}

export const schemaKeywordsMatchType = defineNativeRule({
  id: "schema-keywords-match-type",
  category: "design",
  families: ["openapi", "asyncapi"],
  recommended: true,
  summary: "A schema with a type has no keyword that only constrains values of other types",
  rule: {
    messages: { noEffect: '"{keyword}" has no effect on a schema of type {type}' },
    kinds: schemaKinds((schema, _node, ctx) => {
      const types = declaredTypes(schema)
      if (types === undefined) return
      for (const keyword of Object.keys(schema)) {
        const applies = KEYWORD_TYPES[keyword]
        if (applies !== undefined && !types.has(applies) && !(applies === "number" && types.has("integer")))
          ctx.report({
            message: ctx.message("noEffect", { keyword, type: quoteList([...types]) }),
            path: [keyword],
          })
      }
    }),
  },
  examples: [
    {
      kind: "invalid",
      document: schemaDocument("{ type: integer, minLength: 1 }"),
      messages: ['"minLength" has no effect on a schema of type "integer"'],
    },
    { kind: "valid", document: schemaDocument("{ type: [string, 'null'], minLength: 1 }") },
  ],
})
