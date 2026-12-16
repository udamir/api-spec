// `document-structure` for Arazzo: every object of the description against its object table (Arazzo Specification
// 1.0.1 and 1.1.0, "Fixed Fields"): members the object does not define (`x-` extensions aside, where the object may be
// extended), required members, value types, allowed values, non-empty lists, non-negative numbers, fields that exclude
// each other, the key pattern of the component maps and the versions an Expression Type Object may name.

import { isPlainObject, type JsonObject, type NodeView, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { empty, quote, quoteList, typeMismatch, typeName } from "../../catalog/messages.ts"
import { minorOf, objectOf, rootOf } from "../support.ts"
import {
  COMPONENT_KEY,
  EXPRESSION_VERSIONS,
  tableOf,
  TABLE_KINDS,
  type Field,
  type FieldType,
  type ObjectTable,
} from "./objects.ts"

const EXPECTED: Readonly<Record<FieldType, string>> = {
  string: "a string",
  number: "a number",
  integer: "an integer",
  array: "an array",
  object: "an object",
  schema: "an object or a boolean",
  any: "any value",
  "string-or-object": "a string or an object",
}

/** The test of each field type. */
const IS: Readonly<Record<FieldType, (value: unknown) => boolean>> = {
  string: (value) => typeof value === "string",
  number: (value) => typeof value === "number",
  integer: (value) => Number.isInteger(value),
  array: (value) => Array.isArray(value),
  object: (value) => isPlainObject(value),
  schema: (value) => isPlainObject(value) || typeof value === "boolean",
  any: () => true,
  "string-or-object": (value) => typeof value === "string" || isPlainObject(value),
}

/** True when a value has a field type. */
const hasType = (value: unknown, type: FieldType): boolean => IS[type](value)

/** The pattern of component keys as messages print it. */
const KEY_PATTERN = "^[a-zA-Z0-9._-]+$"

/** The rule context and the table of the visited object. */
interface Check {
  readonly ctx: RuleContext<undefined>
  readonly table: ObjectTable
}

/** The checks of the items of a list or the members of a map. */
const checkEntries = ({ ctx }: Check, key: string, value: unknown, field: Field): void => {
  if (field.items !== undefined && Array.isArray(value))
    for (const [index, item] of value.entries())
      if (!hasType(item, field.items))
        ctx.report({
          path: [key, index],
          message: typeMismatch(`Item of ${quote(key)}`, typeName(item), EXPECTED[field.items]),
        })
  if (field.members !== undefined && isPlainObject(value))
    for (const [name, member] of Object.entries(value))
      if (!hasType(member, field.members))
        ctx.report({
          path: [key, name],
          message: typeMismatch(`Value of ${quote(name)} in ${quote(key)}`, typeName(member), EXPECTED[field.members]),
        })
}

/** The checks of a present field's value beyond its type: allowed values, non-empty lists, non-negative numbers. */
const checkValue = ({ ctx, table }: Check, key: string, value: unknown, field: Field): void => {
  const subject = `Member ${quote(key)} of ${table.name}`
  if (field.values !== undefined && typeof value === "string" && !field.values.includes(value))
    ctx.report({ path: [key], message: `${subject} is ${quote(value)}, not ${quoteList(field.values)}` })
  if (field.nonEmpty === true && Array.isArray(value) && value.length === 0)
    ctx.report({ path: [key], message: empty(table.name, key) })
  if (field.nonNegative === true && typeof value === "number" && value < 0)
    ctx.report({ path: [key], message: `${subject} is negative` })
}

/** The checks of one present field. */
const checkField = (check: Check, key: string, value: unknown, field: Field): void => {
  if (!hasType(value, field.type)) {
    const subject = `Member ${quote(key)} of ${check.table.name}`
    check.ctx.report({ path: [key], message: typeMismatch(subject, typeName(value), EXPECTED[field.type]) })
    return
  }
  checkValue(check, key, value, field)
  checkEntries(check, key, value, field)
}

/** The keys of the component maps against the pattern the specification gives them. */
const checkComponentKeys = ({ ctx }: Check, value: JsonObject): void => {
  for (const [type, map] of Object.entries(value)) {
    if (type.startsWith("x-") || !isPlainObject(map)) continue
    for (const key of Object.keys(map))
      if (!COMPONENT_KEY.test(key))
        ctx.report({ path: [type, key], message: `Component name ${quote(key)} does not match ${quote(KEY_PATTERN)}` })
  }
}

/** The version an Expression Type Object names against the versions of its type. */
const checkExpressionVersion = ({ ctx }: Check, value: JsonObject, minor: 0 | 1): void => {
  const versions = EXPRESSION_VERSIONS[minor][String(value["type"])]
  const version = value["version"]
  if (versions !== undefined && typeof version === "string" && !versions.includes(version))
    ctx.report({
      path: ["version"],
      message: `Expression type ${quote(value["type"])} has version ${quote(version)}, not ${quoteList(versions)}`,
    })
}

/** The members against the table: known fields, and extensions where the object allows them. */
const checkMembers = (check: Check, value: JsonObject): void => {
  const { ctx, table } = check
  for (const [key, member] of Object.entries(value)) {
    const field = table.fields[key]
    if (field !== undefined) checkField(check, key, member, field)
    else if (!(table.extensions && key.startsWith("x-")))
      ctx.report({ path: [key], message: `${table.name} does not allow member ${quote(key)}` })
  }
}

/** The required fields, and the fields that exclude each other. */
const checkPresence = ({ ctx, table }: Check, value: JsonObject): void => {
  for (const [key, field] of Object.entries(table.fields))
    if (field.required === true && !Object.hasOwn(value, key))
      ctx.report({ message: `${table.name} requires member ${quote(key)}` })
  for (const [a, b] of table.exclusive ?? [])
    if (Object.hasOwn(value, a) && Object.hasOwn(value, b))
      ctx.report({ message: `${table.name} has both ${quote(a)} and ${quote(b)}` })
}

const visit = (node: NodeView, ctx: RuleContext<undefined>): void => {
  const value = objectOf(node)
  const minor = minorOf(rootOf(node))
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- every kind the rule visits has a table
  const check: Check = { ctx, table: tableOf(node.kind, minor) as ObjectTable }
  checkMembers(check, value)
  checkPresence(check, value)
  if (node.kind === "arazzo:Components") checkComponentKeys(check, value)
  if (node.kind === "arazzo:ExpressionType") checkExpressionVersion(check, value, minor)
}

export const documentStructure = defineNativeRule({
  id: "document-structure",
  category: "spec",
  families: ["arazzo"],
  recommended: true,
  summary: "Every object has the members its specification allows and requires, with the value types it states",
  rule: { kinds: TABLE_KINDS, visit },
  examples: [
    {
      kind: "invalid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - workflowId: buy\n    steps: [{ stepId: find, operationId: findPet, retries: 3 }]\n",
      messages: ['Step does not allow member "retries"'],
    },
    {
      kind: "valid",
      document:
        "arazzo: 1.1.0\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml, type: openapi }]\nworkflows:\n  - workflowId: buy\n    steps: [{ stepId: find, operationId: findPet, x-note: n }]\n",
    },
  ],
})
