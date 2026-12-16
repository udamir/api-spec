// What the OpenAPI rules read of operations: how messages name one (`GET /pets`), the path item it belongs to, and
// the parameters that apply to it (the path item's, overridden by the operation's own of the same name and location,
// local references followed).

import { getProp, isPlainObject, type JsonObject, type NodeView } from "../../../core/index.ts"
import { quote } from "../../catalog/messages.ts"
import { resolveLocal } from "../../common/support/resolve.ts"

/** The operation as messages name it: `"GET /pets"` (method upper-case, then the path or callback expression). */
export const operationName = (node: NodeView): string =>
  quote(`${String(node.prop("method")).toUpperCase()} ${String(node.prop("path"))}`)

/** One parameter with local references followed, and the path of the list item it is written as. */
export interface ParameterItem {
  readonly value: JsonObject
  readonly name: unknown
  readonly in: unknown
  /** The written path of the list item (the reference, for a referenced parameter). */
  readonly at: readonly (string | number)[]
}

/** The parameters of a `parameters` list that are (or refer to) objects. */
export const parameterItems = (
  root: unknown,
  owner: unknown,
  ownerPath: readonly (string | number)[],
): ParameterItem[] => {
  const list = getProp(owner, "parameters")
  if (!Array.isArray(list)) return []
  return list.flatMap((item, index) => {
    const value = resolveLocal(root, item)
    return isPlainObject(value)
      ? [{ value, name: value["name"], in: value["in"], at: [...ownerPath, "parameters", index] }]
      : []
  })
}

/** The parameters that apply to the operation: the path item's, replaced by the operation's of the same name and in. */
export const effectiveParameters = (root: unknown, node: NodeView): ParameterItem[] => {
  const pathItem = node.parent("oas:PathItem")
  const own = parameterItems(root, node.value, node.writtenPath)
  const shared = pathItem === undefined ? [] : parameterItems(root, pathItem.value, pathItem.path)
  const overridden = (item: ParameterItem): boolean =>
    own.some((mine) => mine.name === item.name && mine.in === item.in)
  return [...shared.filter((item) => !overridden(item)), ...own]
}

/** An OpenAPI 3.1 document with the paths given as YAML text (indented by two spaces), for the rules' examples. */
export const pathsDocument = (paths: string, version = "3.1.0", rest = ""): string =>
  `openapi: ${version}\ninfo: { title: t, version: '1' }\npaths:\n${paths}${rest}`

/** An OpenAPI 2.0 document with the paths given as YAML text, for the rules' examples. */
export const swaggerDocument = (paths: string, rest = ""): string =>
  `swagger: '2.0'\ninfo: { title: t, version: '1' }\npaths:\n${paths}${rest}`
