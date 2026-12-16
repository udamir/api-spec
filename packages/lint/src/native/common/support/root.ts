// The document root for rules that follow local references: captured at the root's visit, which comes first.

import type { NodeView, RuleContext, Visitor } from "../../../core/index.ts"

/** A rule state that holds the document root. */
export interface RootState {
  root: unknown
}

/** A fresh state. */
export const createRootState = (): RootState => ({ root: undefined })

/** The visitor of the document root that keeps it in the state. */
export const captureRoot: Visitor<RootState> = (node: NodeView, ctx: RuleContext<RootState>): void => {
  ctx.state.root = node.value
}
