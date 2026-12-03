// Evaluated properties and items as Ajv computes them statically for `unevaluatedProperties`/`unevaluatedItems`
// (run-time merges are declined, see decline.ts): `properties` marks every declared name, `patternProperties` the
// matching keys, `additionalProperties`/`unevaluatedProperties` everything; an `items` tuple its length, `items`
// (schema), `additionalItems` with a tuple, `contains` and `unevaluatedItems` everything; `allOf` branches and `$ref`
// targets merge.

import { K_NORMAL, K_REF, K_TRUE } from "./constants.ts"
import type { ArrKw, NodeSource, ObjKw, SNode } from "./node.ts"
import type { State } from "./state.ts"

/** What a set of keywords evaluated. */
export class Evaluated {
  allProps = false
  readonly props = new Set<string>()
  allItems = false
  items = 0
}

const fromObject = (o: ObjKw, data: object, out: Evaluated): void => {
  if (o.addProps !== null) out.allProps = true
  for (const name of o.propKeys) out.props.add(name)
  const patterns = o.patterns
  for (const key in data) if (patterns.some((re) => re.test(key))) out.props.add(key)
}

/** Ajv's `contains` runs unless it is ignored (`minContains: 0` without a maximum) or always fails (min > max). */
export const containsRuns = (r: ArrKw): boolean => {
  const { minContains: min, maxContains: max } = r
  return !(max === undefined && min === 0) && !(max !== undefined && min > max)
}

/** Ajv's `contains` marks every item when it runs with a schema that is not always valid. */
export const containsEvaluates = (r: ArrKw): boolean =>
  r.contains !== null && r.contains.kind !== K_TRUE && containsRuns(r)

const fromArray = (r: ArrKw, out: Evaluated): void => {
  if (r.items !== null || r.addItems !== null || containsEvaluates(r)) out.allItems = true
  else if (r.tuple !== null && r.tuple.length > out.items) out.items = r.tuple.length
}

/** What the keywords of `node`, except its own `unevaluated*`, evaluate for `data`. */
export const evaluatedInto = (node: SNode, data: object, st: State, out: Evaluated): void => {
  const a = node.any
  if (a !== null) {
    if (a.ref !== null) collect(a.ref, data, st, out)
    for (const branch of a.allOf ?? []) collect(branch, data, st, out)
  }
  if (node.obj !== null) fromObject(node.obj, data, out)
  if (node.arr !== null) fromArray(node.arr, out)
}

/** Adds what `node` evaluates for `data` to `out`, its own `unevaluated*` keywords included. */
const collect = (node: SNode, data: object, st: State, out: Evaluated): void => {
  if (node.kind === K_REF) return collect(st.source.target(node), data, st, out)
  if (node.kind !== K_NORMAL) return
  evaluatedInto(node, data, st, out)
  if (node.obj?.unevaluated != null) out.allProps = true
  if (node.arr?.unevaluated != null) out.allItems = true
}

const allPropsHere = (node: SNode): boolean =>
  node.obj !== null && (node.obj.addProps !== null || node.obj.unevaluated !== null)

const allItemsHere = (node: SNode): boolean => {
  const r = node.arr
  if (r === null) return false
  return r.items !== null || r.unevaluated !== null || r.addItems !== null || containsEvaluates(r)
}

/** Subschemas whose evaluation Ajv merges statically: allOf branches, an applied `$ref`, `if` with a clause. */
const staticChildren = (node: SNode): SNode[] => {
  const a = node.any
  if (a === null) return []
  const conditional = a.ifS !== null && (a.thenS !== null || a.elseS !== null)
  return [...(a.allOf ?? []), ...(a.ref === null ? [] : [a.ref]), ...(conditional && a.ifS !== null ? [a.ifS] : [])]
}

/** Ajv knows at compile time that every property (`props`) or item is evaluated before `unevaluated*` runs. */
export const evaluatesAll = (source: NodeSource, node: SNode, props: boolean, seen = new Set<SNode>()): boolean => {
  if (seen.has(node)) return false
  seen.add(node)
  if (node.kind === K_REF) return evaluatesAll(source, source.target(node), props, seen)
  if (node.kind !== K_NORMAL) return false
  const merged = staticChildren(node)
  return merged.some(
    (child) => evaluatesAll(source, child, props, seen) || (props ? allPropsHere(child) : allItemsHere(child)),
  )
}
