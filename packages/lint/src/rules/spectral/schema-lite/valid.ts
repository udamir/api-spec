// The boolean form of the lite validator, for input and option checks on hot paths: a schema is compiled once into
// predicates that give Ajv's verdict without building error objects.

import { isObject, itemAt } from "../../../core/index.ts"
import {
  codePoints,
  formatValid,
  inEnum,
  isAdditional,
  isType,
  member,
  patternOf,
  typesOf,
  usesGroup,
} from "./keywords.ts"
import type { LiteNode, LiteSchema } from "./types.ts"

type Predicate = (data: unknown) => boolean

const all =
  (checks: readonly Predicate[]): Predicate =>
  (data) =>
    checks.every((check) => check(data))

const typeCheck = (types: readonly string[]): Predicate =>
  types.length === 1 ? (data) => isType(itemAt(types, 0), data) : (data) => types.some((type) => isType(type, data))

const stringCheck = (schema: LiteSchema): Predicate => {
  const { maxLength, minLength, format } = schema
  return (data) => {
    if (typeof data !== "string") return true
    const length = codePoints(data)
    if (maxLength !== undefined && length > maxLength) return false
    if (minLength !== undefined && length < minLength) return false
    return format === undefined || formatValid(format, data)
  }
}

const arrayCheck = (schema: LiteSchema): Predicate => {
  const { minItems } = schema
  const items = schema.items === undefined ? undefined : compileValid(schema.items)
  return (data) => {
    if (!Array.isArray(data)) return true
    if (minItems !== undefined && data.length < minItems) return false
    return items === undefined || data.every((item: unknown) => items(item))
  }
}

const memberChecks = (schema: LiteSchema): ((object: object, keys: readonly string[]) => boolean) => {
  const properties = Object.entries(schema.properties ?? {}).map(([name, node]) => [name, compileValid(node)] as const)
  const patterns = Object.entries(schema.patternProperties ?? {}).map(
    ([pattern, node]) => [patternOf(pattern), compileValid(node)] as const,
  )
  const additional = schema.additionalProperties
  const extra = additional === undefined || additional === true ? undefined : compileValid(additional)
  return (object, keys) =>
    properties.every(([name, check]) => {
      const value = member(object, name)
      return value === undefined || check(value)
    }) &&
    patterns.every(([regex, check]) => keys.every((key) => !regex.test(key) || check(member(object, key)))) &&
    (extra === undefined || keys.every((key) => !isAdditional(schema, key) || extra(member(object, key))))
}

const objectCheck = (schema: LiteSchema): Predicate => {
  const { minProperties, required = [] } = schema
  const members = memberChecks(schema)
  return (data) => {
    if (!isObject(data)) return true
    const keys = Object.keys(data)
    if (minProperties !== undefined && keys.length < minProperties) return false
    if (required.some((name) => member(data, name) === undefined)) return false
    return members(data, keys)
  }
}

const combinators = (schema: LiteSchema): Predicate[] => {
  const checks: Predicate[] = []
  if (schema.enum !== undefined) {
    const values = schema.enum
    checks.push((data) => inEnum(values, data))
  }
  if (schema.anyOf !== undefined) {
    const branches = schema.anyOf.map(compileValid)
    checks.push((data) => branches.some((branch) => branch(data)))
  }
  if (schema.oneOf !== undefined) {
    const branches = schema.oneOf.map(compileValid)
    checks.push((data) => branches.filter((branch) => branch(data)).length === 1)
  }
  return checks
}

/** A predicate with Ajv's verdict for `node`. */
export const compileValid = (node: LiteNode): Predicate => {
  if (typeof node === "boolean") return () => node
  const types = typesOf(node)
  const checks: Predicate[] = types.length === 0 ? [] : [typeCheck(types)]
  checks.push(...combinators(node))
  if (usesGroup(node, "string")) checks.push(stringCheck(node))
  if (usesGroup(node, "array")) checks.push(arrayCheck(node))
  if (usesGroup(node, "object")) checks.push(objectCheck(node))
  return checks.length === 1 ? itemAt(checks, 0) : all(checks)
}
