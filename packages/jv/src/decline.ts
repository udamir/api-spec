// What the interpreter hands to the Ajv fallback. `unevaluatedProperties`/`unevaluatedItems` are interpreted when
// the properties and items they see are known statically (Ajv's static evaluation: `properties`, `items`,
// `additionalProperties`, `patternProperties`, `allOf`, inlined `$ref`s). When Ajv merges them at run time inside
// conditional code (`anyOf`, `oneOf`, `if` with `then`/`else`, dependent schemas, `$dynamicRef`/`$recursiveRef`, a
// called function with run-time evaluation, a cycle), its generated code has path-dependent results the
// interpreter does not reproduce, so the schema is declined. `errorMessage` (ajv-errors, allErrors only) is
// declined too.

import { K_NORMAL, K_REF } from "./constants.ts"
import type { AnyKw, NodeSource, ObjKw, SNode } from "./node.ts"

const branching = (a: AnyKw | null): boolean => {
  if (a === null) return false
  const conditional = a.ifS !== null && (a.thenS !== null || a.elseS !== null)
  return conditional || a.anyOf !== null || a.oneOf !== null || a.dynRefs !== null
}

const dependent = (o: ObjKw | null): boolean =>
  o !== null &&
  ((o.depsSchema !== null && o.depsSchema.length > 0) || (o.depSchemas !== null && o.depSchemas.length > 0))

/** Ajv merges at run time: a conditional keyword, or `patternProperties` reached through a called function. */
const mergesAtRunTime = (node: SNode, called: boolean): boolean =>
  branching(node.any) || dependent(node.obj) || (called && (node.obj?.patterns.length ?? 0) > 0)

/** True when Ajv merges evaluated properties or items of `start` at run time. */
const dynamicEvaluation = (c: NodeSource, start: SNode): boolean => {
  const seen = new Set<SNode>()
  const stack: (readonly [SNode, boolean])[] = [[start, false]]
  for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
    const [node, called] = entry
    if (seen.has(node)) return true
    seen.add(node)
    if (node.kind === K_REF) stack.push([c.target(node), called || !node.inline])
    if (node.kind !== K_NORMAL) continue
    if (mergesAtRunTime(node, called)) return true
    for (const next of staticallyMerged(node)) stack.push([next, called])
  }
  return false
}

/** Subschemas whose evaluation Ajv merges statically: `allOf` branches and an applied `$ref`. */
const staticallyMerged = (node: SNode): readonly SNode[] => {
  const a = node.any
  if (a === null) return []
  return a.ref === null ? (a.allOf ?? []) : [...(a.allOf ?? []), a.ref]
}

/** The `unevaluated*` keyword of `node` the interpreter declines, or `null`. */
const declinedUnevaluated = (c: NodeSource, node: SNode): string | null => {
  const keyword = node.obj?.unevaluated != null ? "unevaluatedProperties" : "unevaluatedItems"
  const present = node.obj?.unevaluated != null || node.arr?.unevaluated != null
  return present && dynamicEvaluation(c, node) ? keyword : null
}

const notNull = (node: SNode | null): node is SNode => node !== null

const anyChildren = (a: AnyKw): SNode[] => [
  ...[a.not, a.ifS, a.thenS, a.elseS, a.ref].filter(notNull),
  ...(a.anyOf ?? []),
  ...(a.oneOf ?? []),
  ...(a.allOf ?? []),
]

const objectChildren = (o: ObjKw): SNode[] => [
  ...[o.propertyNames, o.addProps, o.unevaluated].filter(notNull),
  ...o.propNodes,
  ...o.patternNodes,
  ...[...(o.depsSchema ?? []), ...(o.depSchemas ?? [])].map((dep) => dep.node),
]

const childrenOf = (node: SNode): SNode[] => {
  const r = node.arr
  const arrayChildren =
    r === null ? [] : [...[r.items, r.addItems, r.contains, r.unevaluated].filter(notNull), ...(r.tuple ?? [])]
  return [
    ...(node.any === null ? [] : anyChildren(node.any)),
    ...arrayChildren,
    ...(node.obj === null ? [] : objectChildren(node.obj)),
  ]
}

const declinedAt = (c: NodeSource, node: SNode, errorMessages: boolean): string | null => {
  if (errorMessages && node.errorMessage) return "errorMessage"
  return declinedUnevaluated(c, node)
}

/** The first keyword the interpreter declines anywhere below `root`, or `null`. */
export const declinedKeyword = (c: NodeSource, root: SNode, errorMessages: boolean): string | null => {
  const seen = new Set<SNode>()
  const stack: SNode[] = [root]
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (seen.has(node)) continue
    seen.add(node)
    if (node.kind === K_REF) stack.push(c.target(node))
    if (node.kind !== K_NORMAL) continue
    const declined = declinedAt(c, node, errorMessages)
    if (declined !== null) return declined
    stack.push(...childrenOf(node))
  }
  return null
}
