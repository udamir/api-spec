// `unevaluatedProperties` (last in the object group) and `unevaluatedItems` (last in the array group).

import { K_FALSE, K_TRUE } from "../core/constants.ts"
import type { ItemsEvaluation } from "../evaluation/ops.ts"
import { evaluatedItems, evaluatedKey, greater } from "../evaluation/run.ts"
import { Evaluated, evaluatedInto } from "../evaluation/static.ts"
import { sub } from "../runtime/kernel.ts"
import type { ArrKw, ObjKw, SNode } from "../compile/node.ts"
import { fail, type State } from "../runtime/state.ts"
import { UNEVALUATED_ITEMS_STEP, UNEVALUATED_PROPERTIES_STEP } from "../runtime/steps.ts"

const unevaluatedPropertyOk = (
  schema: SNode,
  data: Readonly<Record<string, unknown>>,
  key: string,
  st: State,
): boolean => {
  if (schema.kind === K_FALSE) {
    if (st.collect)
      fail(st, "unevaluatedProperties", { unevaluatedProperty: key }, "must NOT have unevaluated properties")
    return false
  }
  UNEVALUATED_PROPERTIES_STEP.key = key
  return sub(schema, Reflect.get(data, key), st, UNEVALUATED_PROPERTIES_STEP)
}

export const unevaluatedPropertiesOk = (
  node: SNode,
  k: ObjKw,
  data: Readonly<Record<string, unknown>>,
  st: State,
): boolean => {
  const schema = k.unevaluated
  if (schema === null || schema.kind === K_TRUE) return true
  const replayed = st.prog
  if (replayed !== null) return keysOk(schema, data, st, (key) => evaluatedKey(replayed.uneval, st, key))
  const evaluated = new Evaluated()
  evaluatedInto(node, data, st, evaluated)
  if (evaluated.allProps) return true
  return keysOk(schema, data, st, (key) => evaluated.props.has(key))
}

/** Validates every key that is not evaluated against `schema`. */
const keysOk = (
  schema: SNode,
  data: Readonly<Record<string, unknown>>,
  st: State,
  evaluated: (key: string) => boolean,
): boolean => {
  const all = st.collect && st.allErrors
  let valid = true
  for (const key in data) {
    if (evaluated(key) || unevaluatedPropertyOk(schema, data, key, st)) continue
    if (!all) return false
    valid = false
  }
  return valid
}

export const unevaluatedItemsOk = (node: SNode, k: ArrKw, data: readonly unknown[], st: State): boolean => {
  const schema = k.unevaluated
  if (schema === null || schema.kind === K_TRUE) return true
  if (st.prog !== null) return replayedItemsOk(schema, data, st, st.prog.unevalItems)
  const evaluated = new Evaluated()
  evaluatedInto(node, data, st, evaluated)
  const from = evaluated.items
  if (evaluated.allItems || data.length <= from) return true
  if (schema.kind !== K_FALSE) return itemsFrom(schema, data, st, from)
  if (st.collect) fail(st, "unevaluatedItems", { limit: from }, `must NOT have more than ${from} items`)
  return false
}

const itemsFrom = (schema: SNode, data: readonly unknown[], st: State, from: number): boolean => {
  const all = st.collect && st.allErrors
  let valid = true
  for (let i = from; i < data.length; i++) {
    UNEVALUATED_ITEMS_STEP.key = i
    if (sub(schema, data[i], st, UNEVALUATED_ITEMS_STEP)) continue
    if (!all) return false
    valid = false
  }
  return valid
}

/**
 * `unevaluatedItems` with the replayed state, evaluated with JavaScript's operators: `len > items` for `false`,
 * else `len <= items` and a loop `for (let i = items; i < len; i++)`. A variable holding `true` or `undefined` keeps
 * those semantics (`true` counts as 1 and starts the loop at the item named "true"; `undefined` checks nothing).
 */
const replayedItemsOk = (schema: SNode, data: readonly unknown[], st: State, state: ItemsEvaluation): boolean => {
  if (state === true) return true
  const items = evaluatedItems(state, st)
  if (schema.kind === K_FALSE) {
    if (!greater(data.length, items)) return true
    if (st.collect) fail(st, "unevaluatedItems", { limit: items }, `must NOT have more than ${String(items)} items`)
    return false
  }
  if (!greater(data.length, items)) return true
  return itemsFromValue(schema, data, st, items)
}

/** The loop from a run-time value: `i` starts at it and is incremented as JavaScript's `i++` does. */
const itemsFromValue = (schema: SNode, data: readonly unknown[], st: State, from: unknown): boolean => {
  const all = st.collect && st.allErrors
  let valid = true
  for (let i: unknown = from; Number(i) < data.length; i = Number(i) + 1) {
    UNEVALUATED_ITEMS_STEP.key = typeof i === "number" ? i : String(i)
    if (sub(schema, Reflect.get(data, String(i)), st, UNEVALUATED_ITEMS_STEP)) continue
    if (!all) return false
    valid = false
  }
  return valid
}
