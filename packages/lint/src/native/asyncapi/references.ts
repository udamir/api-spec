// Local references of an AsyncAPI document as the AsyncAPI rules read them: the path a `$ref` names inside the document
// (bundling rewrites references to other files into local ones or inlines their targets) and the objects a chain of
// such references leads to.

import { fromPointer, getPath, isPlainObject, type JsonObject, type JsonPath } from "../../core/index.ts"

/** The `$ref` of a Reference Object; undefined for any other value. */
export const refOf = (value: unknown): string | undefined => {
  const ref = isPlainObject(value) ? value["$ref"] : undefined
  return typeof ref === "string" ? ref : undefined
}

/** The path a local reference (`#/channels/a`) names; undefined for a reference to another document. */
export const localPath = (ref: string): JsonPath | undefined => (ref.startsWith("#") ? fromPointer(ref) : undefined)

/** Where a chain of local references from a path ends: every path on the way and the object there. */
export interface Followed {
  /** The path itself, then the target of each reference followed. */
  readonly paths: readonly JsonPath[]
  /** The object the chain ends at; undefined when it ends at a missing value, a non-object or a non-local reference. */
  readonly value: JsonObject | undefined
}

const samePath = (a: JsonPath, b: JsonPath): boolean =>
  a.length === b.length && a.every((segment, index) => String(segment) === String(b[index]))

/** Follows the local references from the value at a path (a cycle ends the chain without a value). */
export const follow = (root: unknown, path: JsonPath): Followed => {
  const paths: JsonPath[] = [path]
  let value = getPath(root, path)
  for (let ref = refOf(value); ref !== undefined; ref = refOf(value)) {
    const target = localPath(ref)
    if (target === undefined || paths.some((seen) => samePath(seen, target))) return { paths, value: undefined }
    paths.push(target)
    value = getPath(root, target)
  }
  return { paths, value: isPlainObject(value) ? value : undefined }
}

/** The inline objects of a map at a path, with their keys (members that are references or not objects left out). */
export const inlineMembers = (root: unknown, path: JsonPath): (readonly [string, JsonObject])[] => {
  const map = getPath(root, path)
  if (!isPlainObject(map)) return []
  return Object.entries(map).flatMap(([key, value]) =>
    isPlainObject(value) && refOf(value) === undefined ? [[key, value] as const] : [],
  )
}
