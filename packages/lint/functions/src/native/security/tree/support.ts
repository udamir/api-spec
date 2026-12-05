// The security pack as tree rules (design chapter 16 §16.4, stage T1 of §16.8.3): the shared parts of the ports. A port
// is a `defineRule` definition carried by the v1 rule (`NativeRule.tree`): the tree engine runs it with the rule's
// resolved options (`ctx.options`), the model engine keeps running the v1 `check` (the oracle of the engine
// differential) until T7 removes the v1 API. Every port keeps its v1 rule's targets, messages and places byte for
// byte and visits every (value, kind, scope) node as the model crawl does (`once: false`).

import {
  defineRule,
  type JsonPath,
  type NodeView,
  type ParentView,
  type RuleContext,
  type RuleDefinition,
} from "@aspec/lint-core"
import { OPENAPI, specVersion, type SpecVersion } from "../../meta/support.ts"
import type { NativeRuleImplementation } from "../../types.ts"

/** The parts of a pack rule's port; the pack fixes the rest (`warn`, OpenAPI, every node visited). */
export type PortParts<S> = Omit<RuleDefinition<S>, "severity" | "families" | "once">

/** A pack rule's port. */
export const port = <S = undefined>(parts: PortParts<S>): RuleDefinition<S> =>
  defineRule<S>({ severity: "warn", families: OPENAPI, once: false, ...parts })

/** The v1 implementation whose rules carry their port (the tree engine runs it instead of the v1 `check`). */
export const ported = (implementation: NativeRuleImplementation, tree: RuleDefinition): NativeRuleImplementation => ({
  ...implementation,
  create: (request) => ({ ...implementation.create(request), tree }),
})

/** The document a node belongs to: the value of the topmost kind node above it (the data the walk crawls). */
export const documentOf = (node: NodeView | ParentView): unknown => {
  let top: NodeView | ParentView = node
  for (let parent = top.parent(); parent !== undefined; parent = top.parent()) top = parent
  return top.value
}

/** The spec version of a node's document (`oas2`, `oas3_0`, …), from its version member as the v1 rules read it. */
export const versionOf = (node: NodeView | ParentView): SpecVersion => specVersion(documentOf(node))

/** True for OpenAPI 3.x documents. */
export const isOas3 = (node: NodeView): boolean => versionOf(node) !== "oas2"

/** Reports at a place of the bundle (an absolute path). */
export const reportAt = <S>(ctx: RuleContext<S>, at: JsonPath, message: string): void => ctx.report({ message, at })

/** An operation as messages name it: its method and path (`"post /pets"`). */
export const operationName = (operation: NodeView): string => {
  const item = operation.parent("oas:PathItem")
  return JSON.stringify(`${String(operation.key)} ${String(item?.key)}`)
}

/** True for an operation of the API's own paths (not a callback's, webhook's or a component's). */
export const isPathOperation = (operation: NodeView): boolean =>
  operation.parent("oas:PathItem")?.parent()?.kind === "oas:Paths"
