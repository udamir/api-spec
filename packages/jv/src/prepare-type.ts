// `type` and `nullable` as Ajv's `getSchemaTypes` reads them, and where the type is checked
// (`coerceAndCheckDataType`): upfront, or in the else branch of the one group of a single-type schema.

import { T_ARRAY, T_NULL, T_NUMBER, T_OBJECT, T_STRING, TYPE_BITS } from "./constants.ts"
import type { Factory } from "./factory.ts"
import { addIssue, type Raw, type SNode } from "./node.ts"

const typeList = (type: unknown): readonly unknown[] => {
  if (Array.isArray(type)) return type
  return type === undefined || type === null || type === false || type === 0 || type === "" ? [] : [type]
}

/** `nullable` as Spectral's prepared copy has it: OpenAPI 2.0 `x-nullable: true` becomes `nullable: true`. */
export const nullableOf = (f: Factory, raw: Raw): unknown =>
  f.oas2 && raw["x-nullable"] === true ? true : raw["nullable"]

/** Type bits and count of a schema (`nullable: true` adds null), or the error Ajv throws. */
export const schemaTypes = (f: Factory, raw: Raw): { bits: number; count: number; error: string | null } => {
  const list = typeList(raw["type"])
  let bits = 0
  for (const type of list) {
    const bit = typeof type === "string" ? TYPE_BITS.get(type) : undefined
    if (bit === undefined) return { bits, count: 0, error: `type must be JSONType or JSONType[]: ${list.join(",")}` }
    bits |= bit
  }
  const nullable = nullableOf(f, raw)
  if ((bits & T_NULL) !== 0)
    return { bits, count: list.length, error: nullable === false ? "type: null contradicts nullable: false" : null }
  if (list.length === 0 && nullable !== undefined)
    return { bits, count: 0, error: '"nullable" cannot be used without "type"' }
  return nullable === true
    ? { bits: bits | T_NULL, count: list.length + 1, error: null }
    : { bits, count: list.length, error: null }
}

export const prepareType = (f: Factory, raw: Raw, node: SNode): void => {
  const { bits, count, error } = schemaTypes(f, raw)
  if (error !== null) addIssue(node, "", { missing: false, message: error })
  node.types = bits
  node.typeCount = count
  node.typeRaw = raw["type"]
  node.nullable = nullableOf(f, raw) === true
}

const GROUP_OF: ReadonlyMap<number, (node: SNode) => boolean> = new Map([
  [T_NUMBER, (node: SNode) => node.num !== null],
  [T_STRING, (node: SNode) => node.str !== null],
  [T_ARRAY, (node: SNode) => node.arr !== null],
  [T_OBJECT, (node: SNode) => node.obj !== null],
])

/** Ajv checks a single type in its group's else branch when the schema has keywords of that group. */
export const placeTypeCheck = (node: SNode): void => {
  if (node.typeCount === 0) return
  const hasGroup = node.typeCount === 1 && (GROUP_OF.get(node.types)?.(node) ?? false)
  if (hasGroup) node.deferred = node.types
  else node.upfront = true
}
