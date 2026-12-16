// schema-object-closed: an object the API accepts declares the properties it takes. JSON Schema accepts members that
// `properties` does not name unless `additionalProperties` (or, from OpenAPI 3.1, `unevaluatedProperties`) is false or
// a schema; an open object lets a client set fields the API did not mean to expose (mass assignment). The members of an
// `allOf` are parts of the composed object and are not checked (closing a part would reject the other parts'
// properties). The option `direction` chooses the request side only (default) or every schema.

import { getProp, isObject, type NodeView } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { allows, isRequestSide, SCHEMA_KINDS, typesOf } from "../support/schemas.ts"

/** The keyword's value declares what other members may be: false, or a schema that is not empty. */
const declaresRest = (value: unknown): boolean => value === false || (isObject(value) && Object.keys(value).length > 0)

const isObjectSchema = (schema: unknown): boolean =>
  allows(schema, "object") || (typesOf(schema).length === 0 && isObject(getProp(schema, "properties")))

const isClosed = (schema: unknown): boolean =>
  declaresRest(getProp(schema, "additionalProperties")) || declaresRest(getProp(schema, "unevaluatedProperties"))

/** The schema is an item of an `allOf` list, written there or referenced from there. */
const isAllOfMember = (node: NodeView): boolean => {
  const parent = node.parent()
  const site = parent?.reference === true ? parent.path : node.path
  return site.at(-2) === "allOf"
}

export const objectClosed = defineNativeRule<undefined, { direction: string }>({
  id: "schema-object-closed",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "Objects the API accepts reject undeclared properties",
  options: {
    direction: {
      type: "string",
      default: "requests",
      values: ["requests", "all"],
      summary: "Which schemas are checked: those of requests, or all",
    },
  },
  rule: {
    messages: { open: "Object schema accepts undeclared properties" },
    kinds: SCHEMA_KINDS,
    once: false,
    when: (node, ctx) => ctx.options.direction === "all" || isRequestSide(node),
    visit(node, ctx) {
      if (isObjectSchema(node.value) && !isClosed(node.value) && !isAllOfMember(node))
        ctx.report({ message: ctx.message("open") })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    post:\n      requestBody: { content: { application/json: { schema: { type: object, properties: { name: { type: string } } } } } }\n      responses: { '200': { description: ok } }\n",
      messages: ["Object schema accepts undeclared properties"],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    post:\n      requestBody: { content: { application/json: { schema: { type: object, additionalProperties: false, properties: { name: { type: string } } } } } }\n      responses: { '200': { description: ok } }\n",
    },
  ],
})
