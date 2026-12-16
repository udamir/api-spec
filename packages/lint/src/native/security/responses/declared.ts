// What the response rules read of an operation: its responses (local references followed) and the codes it declares.

import { getObject, hasOwn, type NodeView } from "../../../core/index.ts"
import { resolveLocal } from "../support/refs.ts"

/** The operation's Responses Object (empty without one). */
export const responsesOf = (node: NodeView): Readonly<Record<string, unknown>> =>
  getObject(node.value, "responses") ?? {}

/** The operation declares a response for the status code. */
export const declares = (node: NodeView, code: string): boolean => hasOwn(responsesOf(node), code)

/** Each response of the operation with its code, its local reference followed. */
export const responseEntries = (node: NodeView): (readonly [string, unknown])[] => {
  const root = node.parent("oas:Document")?.value
  return Object.entries(responsesOf(node)).map(([code, response]) => [code, resolveLocal(root, response)])
}

/** The response's header names (Response Object `headers`). */
export const headerNames = (response: unknown): string[] => Object.keys(getObject(response, "headers") ?? {})

/** Where a missing response is reported: the operation's `responses`, else the operation. */
export const responsesPath = (node: NodeView): string[] =>
  getObject(node.value, "responses") === undefined ? [] : ["responses"]
