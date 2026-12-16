// A member that documents an operation (`summary`, `description`, `tags`): present and not empty.

import { isPlainObject, type NodeView, type RuleContext } from "../../../core/index.ts"
import { operationName } from "../support/operation.ts"

/** True for a member that documents nothing: absent, null, a blank string or an empty list. */
const isBlank = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  (typeof value === "string" && value.trim() === "") ||
  (Array.isArray(value) && value.length === 0)

/** A visitor that reports operations without the member, with the rule's message `missing`. */
export const documentedVisitor =
  (member: string) =>
  (node: NodeView, ctx: RuleContext): void => {
    if (isPlainObject(node.value) && isBlank(node.value[member]))
      ctx.report({ message: ctx.message("missing", { operation: operationName(node) }) })
  }
