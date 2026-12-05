// The messages of the type-tree structure check: Redocly's texts for its profile (`struct`, Redocly CLI 2.87.0), and
// fast-lint's own wording (`docs/rule-messages.md`) for the native profile.

import { quote, quoteList } from "../messages.ts"
import { templateText } from "./values.ts"

/** The messages of each problem the structure check reports. */
export interface StructMessages {
  /** A list node that is not an array. */
  listType(typeName: string, key: string | number, actual: string): string
  /** A list with fewer items than its type needs. */
  minItems(key: string | number, minItems: number): string
  /** A node that is not an object. */
  objectType(typeName: string, key: string | number, actual: string): string
  required(typeName: string, name: string): string
  notAllowed(typeName: string, name: string): string
  requiredOneOf(typeName: string, names: readonly string[]): string
  unexpected(typeName: string, name: string): string
  /** `value` is not among `values` (`many`: more values than a message lists). */
  enumValue(name: string, value: unknown, values: readonly string[]): string
  /** `actual` is the JSON type of the member as written (Redocly's `oasTypeOf`). */
  valueType(name: string, expected: string, actual: string): string
  itemType(name: string, index: number, expected: string, actual: string): string
  pattern(name: string, value: string, pattern: string): string
  minimum(name: string, minimum: number, value: unknown): string
}

const MAX_ENUM_VALUES_IN_MESSAGE = 10

export const REDOCLY_MESSAGES: StructMessages = {
  listType: (typeName, _key, actual) => `Expected type \`${typeName}\` (array) but got \`${actual}\``,
  minItems: (key, minItems) =>
    `The \`${String(key)}\` list must have at least ${minItems === 1 ? "one entry" : `${minItems} entries`}.`,
  objectType: (typeName, _key, actual) => `Expected type \`${typeName}\` (object) but got \`${actual}\``,
  required: (_typeName, name) => `The field \`${name}\` must be present on this level.`,
  notAllowed: (_typeName, name) => `The field \`${name}\` is not allowed here.`,
  requiredOneOf: (_typeName, names) => `Must contain at least one of the following fields: ${names.join(", ")}.`,
  unexpected: (_typeName, name) => `Property \`${name}\` is not expected here.`,
  enumValue: (name, value, values) =>
    values.length > MAX_ENUM_VALUES_IN_MESSAGE
      ? `\`${name}\` "${templateText(value)}" is not a valid value.`
      : `\`${name}\` can be one of the following only: ${values.map((item) => `"${item}"`).join(", ")}.`,
  valueType: (_name, expected, actual) => `Expected type \`${expected}\` but got \`${actual}\`.`,
  itemType: (_name, _index, expected, actual) => `Expected type \`${expected}\` but got \`${actual}\`.`,
  pattern: (name, _value, pattern) => `The "${name}" field must match the pattern "${pattern}".`,
  minimum: (name, minimum) => `The value of the ${name} field must be greater than or equal to ${minimum}`,
}

/** A type of the tree as the native messages name it: `SecurityScheme` → `Security scheme`, `Root` → `Document`. */
export const typeLabel = (typeName: string): string => {
  if (typeName === "Root") return "Document"
  const words = typeName.replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2").split(" ")
  return [words[0], ...words.slice(1).map((word) => word.toLowerCase())].join(" ")
}

/** A JSON type name with its article (`an object`, `a string`, `null`). */
const article = (type: string): string => {
  if (type === "null") return "null"
  return /^[aeiou]/.test(type) ? `an ${type}` : `a ${type}`
}

/** The member a node is under: its key, an item's index. */
const subject = (key: string | number): string => (typeof key === "number" ? `Item ${key}` : quote(key))

export const NATIVE_MESSAGES: StructMessages = {
  listType: (_typeName, key, actual) => `${subject(key)} is ${article(actual)}, not an array`,
  minItems: (key, minItems) =>
    minItems === 1 ? `${subject(key)} has no entries` : `${subject(key)} has fewer than ${minItems} entries`,
  objectType: (_typeName, key, actual) => `${subject(key)} is ${article(actual)}, not an object`,
  required: (typeName, name) => `${typeLabel(typeName)} has no ${quote(name)}`,
  notAllowed: (typeName, name) => `${quote(name)} is not allowed in this ${typeLabel(typeName).toLowerCase()}`,
  requiredOneOf: (typeName, names) =>
    names.length === 2
      ? `${typeLabel(typeName)} has neither ${quote(names[0])} nor ${quote(names[1])}`
      : `${typeLabel(typeName)} has none of ${quoteList(names)}`,
  unexpected: (typeName, name) => `${typeLabel(typeName)} has an unknown field ${quote(name)}`,
  enumValue: (name, value, values) =>
    values.length > MAX_ENUM_VALUES_IN_MESSAGE
      ? `${quote(name)} is ${quote(value)}, not an allowed value`
      : `${quote(name)} is ${quote(value)}, not ${quoteList(values)}`,
  valueType: (name, expected, actual) => `${quote(name)} is ${article(actual)}, not ${article(expected)}`,
  itemType: (name, index, expected, actual) =>
    `Item ${index} of ${quote(name)} is ${article(actual)}, not ${article(expected)}`,
  pattern: (name, value, pattern) => `${quote(name)} is ${quote(value)}, which does not match ${quote(pattern)}`,
  minimum: (name, minimum, value) => `${quote(name)} is ${quote(value)}, less than ${minimum}`,
}
