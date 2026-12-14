// When the interpreter replays Ajv's run-time evaluation (eval-props.ts). `unevaluatedProperties`/`unevaluatedItems`
// are interpreted from a static evaluation when the properties and items they see are known statically (Ajv's
// static evaluation: `properties`, `items`, `additionalProperties`, `patternProperties`, `allOf`, inlined `$ref`s).
// When Ajv merges them at run time inside conditional code (`anyOf`, `oneOf`, `if` with `then`/`else`, dependent
// schemas, `$dynamicRef`/`$recursiveRef`, a called function with run-time evaluation, a cycle), its generated code
// has path-dependent results, which the replay reproduces.

import { K_NORMAL, K_REF, VOCAB_2019, type Vocab } from "./constants.ts"
import { replayPrograms, type Programs, type PropsProgram } from "./eval-props.ts"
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

/** `unevaluatedProperties` whose evaluated properties Ajv merges at run time. */
export const replayedProperties = (c: NodeSource, node: SNode): boolean =>
  node.obj?.unevaluated != null && dynamicEvaluation(c, node)

/** `unevaluatedItems` whose evaluated items Ajv merges at run time. */
export const replayedItems = (c: NodeSource, node: SNode): boolean =>
  node.arr?.unevaluated != null && dynamicEvaluation(c, node)

/** Some `unevaluated*` keyword below `root` reads evaluation Ajv merges at run time. */
export const needsReplay = (c: NodeSource, root: SNode): boolean =>
  someNode(c, root, (node) => replayedProperties(c, node) || replayedItems(c, node))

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

/** The subschemas of a normal node (`discriminator` branches aside). */
export const childrenOf = (node: SNode): SNode[] => {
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
    for (const child of childrenOf(node)) stack.push(child)
  }
  return false
}

const inheritsPatternSlot = (prog: PropsProgram): boolean => prog.patternSlot !== null && prog.pattern.length === 0

/**
 * The replay programs of `root`, or `null` when nothing needs them. Ajv 2019-09/2020-12 track evaluated properties
 * and items in every schema; they are replayed when an `unevaluated*` keyword reads evaluation merged at run time, or
 * when `patternProperties` marks keys in a variable an earlier keyword declared, which Ajv's code may leave undefined
 * and then throws on. `resolvedTree`: a document schema (Spectral's resolved copy, references in place).
 */
export const replayFor = (c: NodeSource, root: SNode, vocab: Vocab, resolvedTree = false): Programs | null => {
  if (vocab < VOCAB_2019) return null
  const dynamic = needsReplay(c, root)
  if (!dynamic && !someNode(c, root, (node) => (node.obj?.patternNodes.length ?? 0) > 0)) return null
  const programs = replayPrograms(c, root, vocab, resolvedTree)
  return dynamic || programs.values().some(inheritsPatternSlot) ? programs : null
}
