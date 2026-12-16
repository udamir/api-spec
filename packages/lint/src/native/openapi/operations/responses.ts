// The response classes an operation defines: the codes of its Responses Object (`200`, and in OpenAPI 3.x the ranges
// `2XX`), by their first digit.

import { getProp, isPlainObject, type NodeView, type RuleContext } from "../../../core/index.ts"
import { operationName } from "../support/operation.ts"

/** True when the operation's responses hold a code or range of one of the classes (`"2"`, `"3"`); undefined: no map. */
export const definesClass = (node: NodeView, classes: readonly string[]): boolean | undefined => {
  const responses = getProp(node.value, "responses")
  if (!isPlainObject(responses)) return undefined
  return Object.keys(responses).some((code) => /^[1-5](?:\d\d|XX)$/i.test(code) && classes.includes(code.charAt(0)))
}

/** A visitor that reports operations whose responses have no code of the classes, with the message `missing`. */
export const classVisitor =
  (classes: readonly string[]) =>
  (node: NodeView, ctx: RuleContext): void => {
    if (definesClass(node, classes) === false)
      ctx.report({ message: ctx.message("missing", { operation: operationName(node) }), path: ["responses"] })
  }
