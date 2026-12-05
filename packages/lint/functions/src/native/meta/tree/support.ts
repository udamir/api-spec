// The info, docs, tags, servers and security rules as tree rules (design chapter 16 §16.4, stage T1 of §16.8.3): the
// shared parts of the ports. A port is a `defineRule` definition built per request (profile, options, facets, alias)
// and carried by the v1 rule (`NativeRule.tree`): the tree engine runs it, the model engine keeps running the v1
// `check` (the oracle of the engine differential) until T7 removes the v1 API. Each port keeps its v1 rule's targets,
// messages, places, options and vendor facets byte for byte; the class X rules (Redocly's `no-duplicated-tag-names`,
// `operation-security-required`) stay on the v1 adapter.

import {
  defineRule,
  type JsonPath,
  type NodeView,
  type ParentView,
  type Report,
  type RuleContext,
  type RuleDefinition,
} from "@aspec/lint-core"
import { specVersion, type SpecVersion } from "../support.ts"
import type { NativeRuleImplementation, NativeRuleRequest } from "../types.ts"

/** A port as built: its id is the v1 rule's name. */
export type PortRule<S = unknown> = Omit<RuleDefinition<S>, "id">

/** A request's port; undefined where the rule stays on the v1 adapter. */
export type Port = (request: NativeRuleRequest) => PortRule | undefined

/** The v1 implementation whose rules carry their port (checked options first: the v1 `create` validates them). */
export const ported = (implementation: NativeRuleImplementation, port: Port): NativeRuleImplementation => ({
  ...implementation,
  create: (request) => {
    const rule = implementation.create(request)
    const tree = port(request)
    return tree === undefined ? rule : { ...rule, tree: defineRule({ ...tree, id: rule.name }) }
  },
})

/** The per-document state of a port that reads its document: the root, found once. */
export interface Root {
  root: unknown
}

/** A node a port reads: the visited node or a kind node above it. */
type Node = NodeView | ParentView

/** The document: the value of the topmost kind node above (the data the walk crawls). */
export const documentOf = (node: Node): unknown => {
  let top: Node = node
  for (let parent = top.parent(); parent !== undefined; parent = top.parent()) top = parent
  return top.value
}

/** The document of a visit, found on the first visit of the run. */
export const rootOf = (node: NodeView, ctx: RuleContext<Root>): unknown => {
  const state = ctx.state
  if (state.root === undefined) state.root = documentOf(node)
  return state.root
}

/** A fresh `Root` state (the `create` of a port that reads its document). */
export const rootState = (): Root => ({ root: undefined })

/** The spec version of a node's document, from its version member as the v1 rules read it (Redocly's `detectSpec`). */
export const versionOf = (node: Node): SpecVersion => specVersion(documentOf(node))

/** The node holding a node's list (the reference site's holder for a node reached through a `$ref`). */
export const ownerOf = (node: Node): ParentView | undefined => {
  const parent = node.parent()
  return parent?.kind.endsWith(":Reference") === true ? parent.parent() : parent
}

/** A report at a place of the bundle (an absolute path); the report's other members as given. */
export const at = (path: JsonPath, report: Omit<Report, "at">): Report => ({ ...report, at: path })

/** A port with the fields every port of the group shares (`warn`: the catalog sets the severity). */
export const port = <S = undefined>(parts: Omit<RuleDefinition<S>, "id" | "severity">): PortRule<S> => ({
  severity: "warn",
  ...parts,
})
