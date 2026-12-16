// Visitors of kind targets: the walk visits kind nodes whose value is an object; the rules read it as one.

import { isPlainObject, type JsonObject, type NodeView, type Options, type RuleContext } from "../../../core/index.ts"

/** A visitor that passes the node's value as an object (and skips a node whose value is none). */
export const onObjects =
  <S = unknown, O extends Options = Options>(
    visit: (value: JsonObject, node: NodeView, ctx: RuleContext<S, O>) => void,
  ) =>
  (node: NodeView, ctx: RuleContext<S, O>): void => {
    if (isPlainObject(node.value)) visit(node.value, node, ctx)
  }
