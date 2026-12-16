// `document-structure`: every object of an OpenAPI document has the members its specification allows and requires,
// with the value types it states (the object tables of OpenAPI 2.0, 3.0.4, 3.1.1 and 3.2.0: fixed fields, REQUIRED
// fields and their conditions, field types, "^x-" specification extensions), and lists of objects hold objects.
// Objects are found by the kind tree: each object is checked at its kind (`oas:Info` against the Info Object table).
// Maps check their keys and values: Paths keys begin with "/", Paths and Responses values are objects, Security
// Requirement values are lists. Members of a `$ref` object are left to `ref-no-siblings`, response codes to
// `response-code-valid` and component names to `component-name-valid`.

import { isPlainObject, type JsonObject, type NodeView, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { missing, notAllowed, quote, quoteList, typeMismatch, typeName } from "../../catalog/messages.ts"
import { conditionsOf } from "./conditions.ts"
import { OPENAPI2 } from "./tables/openapi2.ts"
import { OPENAPI3 } from "./tables/openapi3.ts"
import type { FieldType, ObjectTable, VersionTables } from "./tables/table.ts"
import { onObjects } from "../../common/support/visit.ts"

const TABLES: Readonly<Record<string, VersionTables>> = { oas2: OPENAPI2, ...OPENAPI3 }

/** How messages name each JSON type code. */
const EXPECTED: Readonly<Record<Exclude<FieldType, readonly string[]>, string>> = {
  s: "a string",
  b: "a boolean",
  n: "a number",
  i: "an integer",
  o: "an object",
  a: "an array",
  "*": "any value",
}

/** True when the value has the field's type. */
const hasType = (value: unknown, type: Exclude<FieldType, readonly string[]>): boolean => {
  switch (type) {
    case "s":
      return typeof value === "string"
    case "b":
      return typeof value === "boolean"
    case "n":
      return typeof value === "number"
    case "i":
      return Number.isInteger(value)
    case "o":
      return isPlainObject(value)
    case "a":
      return Array.isArray(value)
    case "*":
      return true
  }
}

/** The problem of a field's value, or undefined. */
const valueProblem = (field: string, value: unknown, type: FieldType): string | undefined => {
  if (typeof type !== "string") {
    if (typeof value !== "string") return typeMismatch(quote(field), typeName(value), "a string")
    return type.includes(value) ? undefined : `${quote(field)} is ${quote(value)}, not ${quoteList(type)}`
  }
  return hasType(value, type) ? undefined : typeMismatch(quote(field), typeName(value), EXPECTED[type])
}

/** The list fields whose items are objects (Server, Security Requirement, Tag, Parameter or Reference objects). */
const OBJECT_LISTS: Readonly<Record<string, readonly string[]>> = {
  Document: ["servers", "security", "tags"],
  PathItem: ["servers", "parameters"],
  Operation: ["parameters", "security", "servers"],
}

/** Every item of the list that is not an object. */
const checkItems = (ctx: RuleContext, field: string, list: readonly unknown[]): void =>
  list.forEach((item, index) => {
    if (!isPlainObject(item))
      ctx.report({
        message: typeMismatch(`${quote(field)} item ${index}`, typeName(item), "an object"),
        path: [field, index],
      })
  })

/** One field of an object: allowed, of its type, and the items of an object list objects. */
const checkField = (
  ctx: RuleContext,
  table: ObjectTable,
  lists: readonly string[],
  [field, member]: [string, unknown],
): void => {
  const type = table.fields[field]
  if (type === undefined) {
    if (!field.startsWith("x-")) ctx.report({ message: notAllowed(quote(field), `in ${table.name}`), path: [field] })
    return
  }
  const problem = valueProblem(field, member, type)
  if (problem !== undefined) ctx.report({ message: problem, path: [field] })
  else if (Array.isArray(member) && lists.includes(field)) checkItems(ctx, field, member)
}

const checkObject = (node: NodeView, ctx: RuleContext, value: JsonObject, table: ObjectTable): void => {
  const kind = node.kind.slice("oas:".length)
  const lists = OBJECT_LISTS[kind] ?? []
  for (const entry of Object.entries(value)) checkField(ctx, table, lists, entry)
  const conditions = conditionsOf(kind, value, node.version, node.key)
  for (const field of new Set([...table.required, ...conditions.required]))
    if (value[field] === undefined) ctx.report({ message: missing(table.name, field) })
  const oneOf = conditions.oneOf ?? []
  if (oneOf.length > 0 && !oneOf.some((field) => value[field] !== undefined))
    ctx.report({ message: `${table.name} has none of ${quoteList(oneOf)}` })
}

/** Paths keys begin with "/"; values of Paths and Responses are objects, of Security Requirements lists. */
const checkMap = (ctx: RuleContext, kind: string, value: JsonObject): void => {
  for (const [key, member] of Object.entries(value)) {
    if (key.startsWith("x-")) continue
    if (kind === "Paths" && !key.startsWith("/"))
      ctx.report({ message: `Path ${quote(key)} does not start with "/"`, path: [key] })
    if (kind === "SecurityRequirement") {
      if (!Array.isArray(member))
        ctx.report({
          message: typeMismatch(`Security requirement ${quote(key)}`, typeName(member), "an array"),
          path: [key],
        })
    } else if (!isPlainObject(member)) {
      const subject = kind === "Paths" ? `Path ${quote(key)}` : `Response ${quote(key)}`
      ctx.report({ message: typeMismatch(subject, typeName(member), "an object"), path: [key] })
    }
  }
}

const MAPS = new Set(["Paths", "Responses", "SecurityRequirement"])

const visit = onObjects((value, node, ctx) => {
  const kind = node.kind.slice("oas:".length)
  if (MAPS.has(kind)) return checkMap(ctx, kind, value)
  const table = TABLES[node.version]?.[kind]
  if (table !== undefined) checkObject(node, ctx, value, table)
})

/** Every kind with a table in some version, and the map kinds. */
const KINDS = [...new Set([...Object.values(TABLES).flatMap((tables) => Object.keys(tables)), ...MAPS])].map(
  (kind) => `oas:${kind}`,
)

export const documentStructure = defineNativeRule({
  id: "document-structure",
  category: "spec",
  families: ["openapi"],
  recommended: true,
  summary: "Every object has the members its specification allows and requires, with the value types it states",
  rule: { kinds: KINDS, visit },
  examples: [
    {
      kind: "invalid",
      document: "openapi: 3.1.0\ninfo: { title: 1, version: '1', summary: s, tagline: t }\npaths: {}\n",
      messages: ['"tagline" is not allowed in Info', '"title" is a number, not a string'],
    },
    { kind: "valid", document: "openapi: 3.1.0\ninfo: { title: Pets, version: '1', x-logo: l }\npaths: {}\n" },
  ],
})
