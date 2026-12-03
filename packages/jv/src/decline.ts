// What the interpreter hands to the Ajv fallback. `unevaluatedProperties`/`unevaluatedItems` are interpreted when
// the properties and items they see are known statically (Ajv's static evaluation: `properties`, `items`,
// `additionalProperties`, `patternProperties`, `allOf`, inlined `$ref`s). When Ajv merges them at run time inside
// conditional code (`anyOf`, `oneOf`, `if` with `then`/`else`, dependent schemas, `$dynamicRef`/`$recursiveRef`, a
// called function with run-time evaluation, a cycle), its generated code has path-dependent results the
// interpreter does not reproduce, so the schema is declined. `errorMessage` (ajv-errors, allErrors only) is
// declined where the interpreter does not prepare it: message templates, values ajv-errors' meta-schema rejects, and
// every `errorMessage` of a document validator (its compiler serves both allErrors settings).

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

/** `unevaluatedProperties` whose evaluated properties Ajv merges at run time (replayed by eval-props.ts). */
export const replayedProperties = (c: NodeSource, node: SNode): boolean =>
  node.obj?.unevaluated != null && dynamicEvaluation(c, node)

/** The `unevaluated*` keyword of `node` the interpreter declines (`replay`: properties are replayed), or `null`. */
const declinedUnevaluated = (c: NodeSource, node: SNode, replay: boolean): string | null => {
  if (node.arr?.unevaluated != null && dynamicEvaluation(c, node)) return "unevaluatedItems"
  return !replay && replayedProperties(c, node) ? "unevaluatedProperties" : null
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

/** True when some normal node below `root` (references followed) satisfies `test`. */
export const someNode = (c: NodeSource, root: SNode, test: (node: SNode) => boolean): boolean => {
  const seen = new Set<SNode>()
  const stack: SNode[] = [root]
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (seen.has(node)) continue
    seen.add(node)
    if (node.kind === K_REF) stack.push(c.target(node))
    if (node.kind !== K_NORMAL) continue
    if (test(node)) return true
    stack.push(...childrenOf(node))
  }
  return false
}

/** The first keyword the interpreter declines anywhere below `root`, or `null`; `errorMessage` wins (see prepared.ts). */
export const declinedKeyword = (c: NodeSource, root: SNode, errorMessages: boolean, replay = false): string | null => {
  const seen = new Set<SNode>()
  const stack: SNode[] = [root]
  let unevaluated: string | null = null
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (seen.has(node)) continue
    seen.add(node)
    if (node.kind === K_REF) stack.push(c.target(node))
    if (node.kind !== K_NORMAL) continue
    if (errorMessages && node.errorMessage && node.em === null) return "errorMessage"
    unevaluated ??= declinedUnevaluated(c, node, replay)
    stack.push(...childrenOf(node))
  }
  return unevaluated
}
