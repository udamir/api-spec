// The subjects of a configurable rule on one model node (Redocly's subject visitor, Redocly CLI 2.87.0
// `rules/common/assertions/utils.ts`, MIT): the node as its Redocly type, the members of its type at a member
// position, every typed node for `any`, the extensions of a typed object for `SpecExtension`; then Redocly's `where`
// chain over the typed ancestors.

import type { ModelNode } from "../../../core/index.ts"
import { applyAssertions, type KeyPredicate } from "./apply.ts"
import { kindsOf, positionOf, TYPE_TABLES, typeOfKind, type RedoclyVersion } from "./positions.ts"
import type { AssertionDefinition, AssertToApply } from "./types.ts"
import { membersAt, siteOf, typedAncestors, typedNode, type Typed, type WalkEnv } from "./walk.ts"

/** A definition ready to run on typed nodes: its key locators and assertions. */
export interface Compiled {
  readonly definition: AssertionDefinition
  readonly predicates: readonly KeyPredicate[]
  readonly asserts: readonly AssertToApply[]
}

/** The model kinds a subject type can be found at in the versions. */
export const subscriptions = (type: string, versions: readonly RedoclyVersion[]): string[] => {
  const kinds = versions.flatMap((version) => {
    if (type === "any" || type === "SpecExtension") return kindsOf(TYPE_TABLES[version])
    return positionOf(version, type)?.kinds ?? []
  })
  return [...new Set(kinds)]
}

/** The type of a model node itself, when the version types it. */
const ownType = (env: WalkEnv, node: ModelNode): string | undefined => {
  const type = typeOfKind(node.kind, siteOf(node).key)
  const position = type === undefined ? undefined : positionOf(env.version, type)
  return position !== undefined && position.members === undefined && position.kinds.includes(node.kind)
    ? type
    : undefined
}

/** The member positions of a node's kind (their members are typed nodes the model has no node for). */
const memberTypes = (env: WalkEnv, node: ModelNode): Typed[] =>
  Object.entries(TYPE_TABLES[env.version]).flatMap(([type, position]) =>
    position.members !== undefined && position.kinds.includes(node.kind) ? membersAt(env, node, type, position) : [],
  )

/** Members a typed object declares with a type of their own (`x-logo`, `x-tagGroups`): not `SpecExtension`. */
const declared = (env: WalkEnv, node: ModelNode): Set<string> =>
  new Set(
    Object.values(TYPE_TABLES[env.version]).flatMap((position) =>
      position.kinds.includes(node.kind) ? (position.members ?? []).flatMap((segments) => segments.slice(0, 1)) : [],
    ),
  )

const extensions = (env: WalkEnv, node: ModelNode): Typed[] => {
  if (ownType(env, node) === undefined || typeof node.value !== "object" || node.value === null) return []
  const known = declared(env, node)
  const keys = Object.keys(node.value).filter((key) => key.startsWith("x-") && !known.has(key))
  return membersAt(env, node, "SpecExtension", { kinds: [node.kind], members: keys.map((key) => [key]) })
}

/** The subjects of a type on a model node. */
export const subjectsOf = (env: WalkEnv, node: ModelNode, type: string): Typed[] => {
  if (type === "any") {
    const own = ownType(env, node)
    return [...(own === undefined ? [] : [typedNode(env, node, own)]), ...memberTypes(env, node)]
  }
  if (type === "SpecExtension") return extensions(env, node)
  const position = positionOf(env.version, type)
  if (position === undefined || !position.kinds.includes(node.kind)) return []
  if (position.keys !== undefined && !position.keys.includes(String(siteOf(node).key))) return []
  return position.members === undefined ? [typedNode(env, node, type)] : membersAt(env, node, type, position)
}

const keyOf = (typed: Typed): string | number => typed.key ?? ""

/** A typed node passes a definition: its key passes the locators and its assertions find no problem. */
export const passes = (compiled: Compiled, typed: Typed): boolean =>
  compiled.predicates.every((predicate) => predicate(keyOf(typed))) &&
  applyAssertions(compiled.definition, compiled.asserts, typed).length === 0

/** True when the key of a subject passes the locators. */
export const located = (compiled: Compiled, typed: Typed): boolean =>
  compiled.predicates.every((predicate) => predicate(keyOf(typed)))

/** The index of the nearest ancestor of `type` from `from` on; -1 when a node of `child` comes first or none is. */
const nearest = (ancestors: readonly Typed[], from: number, type: string, child: string): number => {
  for (let index = from; index < ancestors.length; index++) {
    const found = ancestors[index]?.type
    if (found === type) return index
    if (found === child) return -1
  }
  return -1
}

/**
 * Redocly's `where` chain: from the last item to the first, the nearest typed ancestor of each item's type (above the
 * previous one) passes the item; a failing ancestor does not fall back to an outer one, and a level activates only
 * the outermost nodes of the next level's type below it (no node of that type in between).
 */
export const whereHolds = (env: WalkEnv, subject: Typed, chain: readonly Compiled[], fromMember: boolean): boolean => {
  if (chain.length === 0) return true
  const ancestors = typedAncestors(env, subject.holder, subject.sitePath, fromMember)
  let index = 0
  let child = subject.type
  for (const item of chain.toReversed()) {
    const type = item.definition.subject.type
    index = nearest(ancestors, index, type, child)
    const ancestor = index < 0 ? undefined : ancestors[index]
    if (ancestor === undefined || !passes(item, ancestor)) return false
    child = type
    index++
  }
  return true
}
