// Redocly's `struct` visitor (Redocly CLI 2.87.0 `packages/core/src/rules/common/struct.ts` and the helpers of
// `rules/utils.ts` it uses, MIT, see NOTICE): a node of a list type must be an array with enough items, any other node
// an object (a boolean Schema in OpenAPI 3.1+), with its required members, only the members its type allows, at least
// one of `requiredOneOf`, and each scalar member of its schema's JSON type, value, item type, pattern and lower bound.
// Messages by profile (`document-schema-messages.ts`).

import { isPlainObject, type JsonPath } from "../../../core/index.ts"
import { suggestionsFor } from "../suggest.ts"
import type { StructMessages } from "./document-schema-messages.ts"
import {
  isNamedType,
  SPEC_EXTENSION,
  type NormalizedNodeType,
  type NormalizedScalarSchema,
} from "./document-schema-types.ts"
import type { Visit } from "./document-schema-walk.ts"
import { matchesType, oasTypeOf } from "./values.ts"

/** A problem below the visited node, on the key of its last member or not, with Redocly's suggestions. */
export interface StructProblem {
  readonly message: string
  readonly path: JsonPath
  readonly onKey: boolean
  readonly suggest?: readonly string[]
}

/** What the visitor needs besides the node. */
export interface StructContext {
  /** The target of a reference (undefined when it does not resolve); any other value as it is. */
  readonly resolve: (value: unknown) => unknown
  /** OpenAPI 3.1 or 3.2: `true` and `false` are Schema Objects. */
  readonly booleanSchemas: boolean
  readonly messages: StructMessages
  readonly report: (problem: StructProblem) => void
}

const matches = (value: unknown, type: string): boolean => matchesType(value, type, false)

/** A list type: the node must be an array with at least `minItems` items. */
const checkList = (visit: Visit, context: StructContext): void => {
  const { node, type } = visit
  if (!Array.isArray(node)) {
    const message = context.messages.listType(type.name, visit.key, oasTypeOf(node))
    context.report({ message, path: [], onKey: false })
    visit.ignore()
  } else if (type.minItems !== undefined && node.length < type.minItems)
    context.report({ message: context.messages.minItems(visit.key, type.minItems), path: [], onKey: false })
}

/** The members the node lacks. */
const checkRequired = (visit: Visit, node: Readonly<Record<string, unknown>>, context: StructContext): void => {
  const { type } = visit
  const required = typeof type.required === "function" ? type.required(node, visit.key) : type.required
  if (required === undefined) return
  for (const name of required)
    if (!Object.hasOwn(node, name))
      context.report({ message: context.messages.required(type.name, name), path: [], onKey: true })
}

/** The declared members the node's type does not allow for this node (`allowed`). */
const checkAllowed = (type: NormalizedNodeType, node: Readonly<Record<string, unknown>>, context: StructContext) => {
  const allowed = type.allowed?.(node)
  if (allowed === undefined) return
  const declared = Object.keys(type.properties)
  const prefix = type.extensionsPrefix
  for (const name of Object.keys(node))
    if (!allowed.includes(name) && !(prefix !== undefined && name.startsWith(prefix)) && declared.includes(name))
      context.report({ message: context.messages.notAllowed(type.name, name), path: [name], onKey: true })
}

/** At least one of `requiredOneOf`. */
const checkOneOf = (type: NormalizedNodeType, node: Readonly<Record<string, unknown>>, context: StructContext) => {
  const oneOf = type.requiredOneOf
  if (oneOf !== undefined && !oneOf.some((name) => Object.hasOwn(node, name)))
    context.report({ message: context.messages.requiredOneOf(type.name, oneOf), path: [], onKey: true })
}

/** The schema of a member: declared, else the catch-all, chosen by value for a function. */
const fieldOf = (type: NormalizedNodeType, name: string, value: unknown) => {
  const declared = Object.hasOwn(type.properties, name) ? type.properties[name] : undefined
  const field = declared === undefined ? type.additionalProperties : declared
  return typeof field === "function" ? field(value, name) : field
}

/** A member with a scalar schema: its name, value as written and value (as written, or the target of a reference). */
interface Member {
  readonly name: string
  readonly raw: unknown
  readonly value: unknown
}

/** The enum of the member's items and its own enum; false when the member has no enum. */
const checkEnums = (schema: NormalizedScalarSchema, member: Member, context: StructContext): boolean => {
  const { name, value } = member
  const itemEnum = schema.items?.enum
  if (itemEnum !== undefined && Array.isArray(value))
    for (let index = 0; index < value.length; index++) {
      const item: unknown = value[index]
      if (!(itemEnum as readonly unknown[]).includes(item))
        context.report({
          message: context.messages.enumValue(name, item, itemEnum),
          path: [name, index],
          onKey: false,
          suggest: suggestionsFor(item, itemEnum),
        })
    }
  const values = schema.enum
  if (values === undefined) return false
  if (!(values as readonly unknown[]).includes(value))
    context.report({
      message: context.messages.enumValue(name, value, values),
      path: [name],
      onKey: false,
      suggest: suggestionsFor(value, values),
    })
  return true
}

/** The JSON type of the member and of its items (Redocly's `else if` chain); true for a member of the wrong type. */
const checkTypes = (schema: NormalizedScalarSchema, member: Member, context: StructContext): boolean => {
  const { name, value, raw } = member
  if (schema.type !== undefined && !matches(value, schema.type)) {
    const message = context.messages.valueType(name, schema.type, oasTypeOf(raw))
    context.report({ message, path: [name], onKey: false })
    return true
  }
  const itemsType = schema.items?.type
  // the member as written is an array (Redocly's `oasTypeOf(value) === "array"`)
  if (itemsType !== undefined && Array.isArray(raw) && Array.isArray(value))
    for (let index = 0; index < value.length; index++) {
      const item: unknown = value[index]
      if (!matches(item, itemsType))
        context.report({
          message: context.messages.itemType(name, index, itemsType, oasTypeOf(item)),
          path: [name, index],
          onKey: false,
        })
    }
  return false
}

/** JavaScript's `minimum > value` for a JSON value (an array compares as its joined text, an object never). */
const greater = (minimum: number, value: unknown): boolean =>
  !isPlainObject(value) && minimum > Number(Array.isArray(value) ? value.join(",") : value)

/** The pattern and lower bound of a scalar member. */
const checkBounds = (schema: NormalizedScalarSchema, member: Member, context: StructContext): void => {
  const { name, value, raw } = member
  const { pattern, minimum } = schema
  if (pattern instanceof RegExp && typeof value === "string" && !pattern.test(value))
    context.report({ message: context.messages.pattern(name, value, pattern.source), path: [name], onKey: false })
  // Redocly compares the member as written with `>`
  if (typeof minimum === "number" && greater(minimum, raw))
    context.report({ message: context.messages.minimum(name, minimum, raw), path: [name], onKey: false })
}

/** An undeclared member (an extension is allowed anywhere). */
const checkUnexpected = (visit: Visit, name: string, context: StructContext): void => {
  if (!name.startsWith("x-"))
    context.report({
      message: context.messages.unexpected(visit.type.name, name),
      path: [name],
      onKey: true,
      suggest: suggestionsFor(name, Object.keys(visit.type.properties)),
    })
}

/** One member of an object node. */
const checkMember = (visit: Visit, name: string, raw: unknown, context: StructContext): void => {
  const schema = fieldOf(visit.type, name, raw)
  // a node of the tree is checked when the walk reaches it; `null` declares a member without checks
  if (schema === null || isNamedType(schema)) return
  if (schema === undefined) {
    checkUnexpected(visit, name, context)
    return
  }
  const value = schema.resolvable === false ? raw : context.resolve(raw)
  const member: Member = { name, raw, value }
  if (!checkEnums(schema, member, context) && checkTypes(schema, member, context)) visit.ignore()
  checkBounds(schema, member, context)
}

/** Redocly's `struct` on one node. */
export const checkNode = (visit: Visit, context: StructContext): void => {
  const { node, type } = visit
  if (type.items !== undefined) {
    checkList(visit, context)
    return
  }
  if (typeof node === "boolean" && type.name === "Schema" && context.booleanSchemas) return
  if (!isPlainObject(node)) {
    // the structure of unknown extensions is not checked
    if (type !== SPEC_EXTENSION)
      context.report({
        message: context.messages.objectType(type.name, visit.key, oasTypeOf(node)),
        path: [],
        onKey: false,
      })
    visit.ignore()
    return
  }
  checkRequired(visit, node, context)
  checkAllowed(type, node, context)
  checkOneOf(type, node, context)
  // the walk has read the member names of an object node
  for (const name of visit.keys ?? Object.keys(node)) checkMember(visit, name, node[name], context)
}
