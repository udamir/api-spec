// Entries of a host view: the operations of a document (the default entries of a summary) and the definitions an
// operation references (what a single-operation view shows besides the operation).

import { fromPointer, getPath, getProp, isObjectLike, toPointer } from "@api-spec/lint-core"
import { buildModel } from "@api-spec/lint-model"
import type { EntryMap, OperationEntry } from "./types.ts"

const stringOf = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined)

/** The operations of an OpenAPI, AsyncAPI or ProtoAPI document (callbacks and webhooks included), in crawl order. */
export const operationEntries = (data: unknown): OperationEntry[] =>
  buildModel(data)
    .nodes("Operation")
    .map((node) => ({
      id: node.pointer(),
      pointer: node.pointer(),
      name: stringOf(node.get("name")),
      method: stringOf(node.get("method")),
      path: stringOf(node.get("path")),
    }))

/** One entry per operation, by pointer. */
export const operationMap = (operations: readonly OperationEntry[]): EntryMap =>
  Object.fromEntries(operations.map((operation) => [operation.id, [operation.pointer]]))

/** The pointer of a local reference (`#/components/schemas/Pet`), undefined for any other reference. */
const localTarget = (ref: unknown): string | undefined =>
  typeof ref === "string" && ref.startsWith("#") ? toPointer(fromPointer(ref)) : undefined

/** The local references in a subtree (each object once). */
const referencesIn = (root: unknown, seen: WeakSet<object>): string[] => {
  const found: string[] = []
  const stack: unknown[] = [root]
  while (stack.length > 0) {
    const node = stack.pop()
    if (!isObjectLike(node) || seen.has(node)) continue
    seen.add(node)
    const target = localTarget(getProp(node, "$ref"))
    if (target !== undefined) found.push(target)
    for (const key of Object.keys(node)) stack.push(getProp(node, key))
  }
  return found
}

/**
 * The pointer and the pointers of every definition it references, transitively, in discovery order: what a view of
 * one entry shows besides the entry (references to other documents are not followed).
 */
export const referencedPointers = (data: unknown, pointer: string): string[] => {
  const pointers = new Set([pointer])
  const seen = new WeakSet<object>()
  // a Set iterates the members added during the loop, so targets are walked in turn
  for (const at of pointers)
    for (const target of referencesIn(getPath(data, fromPointer(at)), seen)) pointers.add(target)
  return [...pointers]
}
