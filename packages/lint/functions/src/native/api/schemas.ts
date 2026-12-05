// Schema helpers of Redocly's rules (`rules/utils.ts` `resolveSchema`, `schemaHasProperty`; MIT, see NOTICE) over the
// bundle, and absolute reports (a place anywhere in the bundle, not below the checked node).

import {
  getProp,
  getString,
  hasOwn,
  isObject,
  type JsonPath,
  type ModelNode,
  type NativeReport,
  type NativeRuleContext,
} from "@aspec/lint-core"
import { refTarget, resolveRef } from "./support.ts"

/** The document node above a node (path `[]`): `at` of a report at an absolute path. */
export const documentNode = (node: ModelNode): ModelNode => {
  let top = node
  for (let parent = node.parent(); parent !== undefined; parent = parent.parent()) top = parent
  return top
}

/** Reports at an absolute path of the bundle. */
export const reportAt = (
  context: NativeRuleContext,
  node: ModelNode,
  report: NativeReport & { path: JsonPath },
): void => context.report({ ...report, at: documentNode(node) })

/** Redocly's `resolveSchema`: the schema (a `$ref` followed) and where it is; `at` is where the value is written. */
export const resolveSchema = (root: unknown, value: unknown, at: JsonPath): { value: unknown; path: JsonPath } => {
  if (getString(value, "$ref") === undefined) return { value, path: at }
  return resolveRef(root, value) ?? { value: undefined, path: at }
}

/** The `$ref` objects a chain of references passes through after the first (Redocly's composed-ref hops). */
const chainHops = (root: unknown, value: unknown): unknown[] => {
  const hops: unknown[] = []
  let target = refTarget(root, getString(value, "$ref"))
  while (target !== undefined && getString(target, "$ref") !== undefined && !hops.includes(target)) {
    hops.push(target)
    target = refTarget(root, getString(target, "$ref"))
  }
  return hops
}

const definesProperty = (root: unknown, schema: unknown, name: string, visited: Set<unknown>): boolean => {
  const properties = getProp(schema, "properties")
  if (isObject(properties) && hasOwn(properties, name) && properties[name] !== undefined) return true
  const allOf = getProp(schema, "allOf")
  if (Array.isArray(allOf) && allOf.some((branch) => schemaHasProperty(root, branch, name, visited))) return true
  return ["anyOf", "oneOf"].some((keyword) => {
    const branches = getProp(schema, keyword)
    return (
      Array.isArray(branches) &&
      branches.length > 0 &&
      branches.every((branch) => schemaHasProperty(root, branch, name, new Set(visited)))
    )
  })
}

/** Redocly's `schemaHasProperty`: the schema or a composition it is made of defines the property. */
export const schemaHasProperty = (
  root: unknown,
  value: unknown,
  name: string,
  visited = new Set<unknown>(),
): boolean => {
  const isRef = getString(value, "$ref") !== undefined
  if (isRef && definesProperty(root, value, name, visited)) return true
  const schema = isRef ? resolveRef(root, value)?.value : value
  if (!isObject(schema)) return false
  if (!visited.has(schema)) {
    visited.add(schema)
    if (definesProperty(root, schema, name, visited)) return true
  }
  return isRef && chainHops(root, value).some((hop) => hopDefines(root, hop, name, visited))
}

/** A composed `$ref` the resolution passed through contributes its sibling keywords too. */
const hopDefines = (root: unknown, hop: unknown, name: string, visited: Set<unknown>): boolean => {
  if (visited.has(hop)) return false
  visited.add(hop)
  return definesProperty(root, hop, name, visited)
}
