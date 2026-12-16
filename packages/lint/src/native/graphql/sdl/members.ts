// The members of a schema in document order, each with the names a message gives it: type definitions and
// extensions, fields and input fields (`User.id`), arguments of fields and directives (`User.friends`, `@include`),
// enum values.

import type { GqlEnumValue, GqlField, GqlInputValue, GqlTypeDefinition } from "../../../core/index.ts"
import { argumentsOf, isDirectiveDefinition, isTypeNode, type NamedType, type SchemaView } from "./schema.ts"

/** A field of an object or interface type, or a field of an input object type (`input`). */
export interface FieldEntry {
  readonly type: NamedType
  readonly node: GqlField | GqlInputValue
  readonly input: boolean
  /** `Type.field`. */
  readonly label: string
}

/** An argument of a field or of a directive definition. */
export interface ArgumentEntry {
  readonly node: GqlInputValue
  /** The field (`Type.field`) or directive (`@name`) the argument belongs to. */
  readonly owner: string
}

/** A value of an enum type. */
export interface EnumValueEntry {
  readonly type: NamedType
  readonly node: GqlEnumValue
}

/** Every field of object, interface and input object types (definitions and extensions), in document order. */
export const fieldEntries = (schema: SchemaView): FieldEntry[] =>
  schema.entries.flatMap(({ type, node }) =>
    (node.fields ?? []).map((field) => ({
      type,
      node: field,
      input: type.group === "inputObjects",
      label: `${type.name}.${field.name.value}`,
    })),
  )

/** The arguments of the fields of a type definition or extension. */
const fieldArguments = (node: GqlTypeDefinition): ArgumentEntry[] =>
  (node.fields ?? []).flatMap((field) =>
    (argumentsOf(field) ?? []).map((arg) => ({ node: arg, owner: `${node.name.value}.${field.name.value}` })),
  )

/** Every argument of a field or of a directive definition, in document order. */
export const argumentEntries = (schema: SchemaView): ArgumentEntry[] =>
  schema.document.definitions.flatMap((definition) => {
    if (isDirectiveDefinition(definition))
      return (definition.arguments ?? []).map((node) => ({ node, owner: `@${definition.name.value}` }))
    return isTypeNode(definition) ? fieldArguments(definition) : []
  })

/** Every value of an enum type (definitions and extensions), in document order. */
export const enumValueEntries = (schema: SchemaView): EnumValueEntry[] =>
  schema.entries.flatMap(({ type, node }) => (node.values ?? []).map((value) => ({ type, node: value })))
