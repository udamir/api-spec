// The visitor the protobuf casing rules share: the name of each visited definition checked against one case style of
// the style guide (PascalCase for messages, enums, services and RPCs, lower_snake_case for fields and oneofs,
// UPPER_SNAKE_CASE for enum values).

import type { NodeView, RuleContext } from "../../../core/index.ts"
import { isCasing, type Casing } from "../../shared/naming/index.ts"
import { messageTitle } from "../model.ts"

/** The case styles the protobuf rules check. */
type ProtoCasing = Extract<Casing, "pascal" | "snake" | "upper-snake">

/**
 * A visitor that reports the message `casing` when the name `nameOf` gives is not in the case style; the message gets
 * the name as `{name}` and the other arguments `argsOf` gives.
 */
export const caseVisitor =
  (
    casing: ProtoCasing,
    nameOf: (node: NodeView) => string,
    argsOf: (node: NodeView) => Readonly<Record<string, string>> = () => ({}),
  ) =>
  (node: NodeView, ctx: RuleContext): void => {
    const name = nameOf(node)
    if (!isCasing(name, casing)) ctx.report({ message: ctx.message("casing", { ...argsOf(node), name }) })
  }

/** The key of the node: the name of a field, oneof, enum value or RPC. */
export const keyOf = (node: NodeView): string => String(node.key)

/** The `{message}` argument of a field: the simple name of the message that declares it. */
export const messageOf = (node: NodeView): Readonly<Record<string, string>> => ({ message: messageTitle(node) })
