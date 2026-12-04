// The array keyword group, in Ajv's order: maxItems, minItems, additionalItems + items (draft 4-2019) or
// prefixItems + items (2020), contains (with minContains/maxContains from 2019-09), uniqueItems, unevaluatedItems.

import { itemAt } from "@fast-lint/core"
import { K_FALSE, K_TRUE } from "./constants.ts"
import { typeOk } from "./datatype.ts"
import { equal } from "./equal.ts"
import { runOps } from "./eval-run.ts"
import { sub } from "./kernel.ts"
import { unevaluatedItemsOk } from "./kw-unevaluated.ts"
import type { ArrKw, SNode } from "./node.ts"
import { allPass, fail, type Check, type State } from "./state.ts"
import { CONTAINS_STEP, ITEMS_STEP } from "./steps.ts"

const maxItemsOk = (k: ArrKw, data: readonly unknown[], st: State): boolean => {
  const max = k.maxItems
  if (max === undefined || data.length <= max) return true
  if (st.collect) fail(st, "maxItems", { limit: max }, `must NOT have more than ${max} items`)
  return false
}

const minItemsOk = (k: ArrKw, data: readonly unknown[], st: State): boolean => {
  const min = k.minItems
  if (min === undefined || data.length >= min) return true
  if (st.collect) fail(st, "minItems", { limit: min }, `must NOT have fewer than ${min} items`)
  return false
}

const tooManyItems = (keyword: string, n: number, st: State): false => {
  if (st.collect) fail(st, keyword, { limit: n }, `must NOT have more than ${n} items`)
  return false
}

/** Validates the items after the tuple through the keyword's shared step. */
const restItems = (schema: SNode, k: ArrKw, data: readonly unknown[], st: State): boolean => {
  const step = k.addItemsStep
  const all = st.collect && st.allErrors
  let valid = true
  for (let i = k.tupleSteps.length; i < data.length; i++) {
    step.key = i
    if (sub(schema, data[i], st, step)) continue
    if (!all) return false
    valid = false
  }
  return valid
}

/** Items after the tuple: `additionalItems` (draft 4-2019) or `items` next to `prefixItems` (2020). */
const additionalItemsOk = (k: ArrKw, data: readonly unknown[], st: State): boolean => {
  const schema = k.addItems
  const tuple = k.tuple
  if (schema === null || tuple === null || schema.kind === K_TRUE || data.length <= tuple.length) return true
  return schema.kind === K_FALSE ? tooManyItems(k.addItemsStep.seg, tuple.length, st) : restItems(schema, k, data, st)
}

/** Validates every item against `schema` (`items`). */
const eachItem = (schema: SNode, data: readonly unknown[], st: State): boolean => {
  const all = st.collect && st.allErrors
  let valid = true
  for (let i = 0; i < data.length; i++) {
    ITEMS_STEP.key = i
    if (sub(schema, data[i], st, ITEMS_STEP)) continue
    if (!all) return false
    valid = false
  }
  return valid
}

const tupleOk = (k: ArrKw, data: readonly unknown[], st: State): boolean => {
  const tuple = k.tuple
  if (tuple === null) return true
  if (st.prog !== null) runOps(st.prog.tuple, st)
  const all = st.collect && st.allErrors
  let valid = true
  const n = Math.min(tuple.length, data.length)
  for (let i = 0; i < n; i++) {
    if (sub(itemAt(tuple, i), data[i], st, itemAt(k.tupleSteps, i))) continue
    if (!all) return false
    valid = false
  }
  return valid
}

const itemsOk = (k: ArrKw, data: readonly unknown[], st: State): boolean => {
  const schema = k.items
  return schema === null || schema.kind === K_TRUE || eachItem(schema, data, st)
}

const containsError = (k: ArrKw, st: State): false => {
  if (!st.collect) return false
  const min = k.minContains
  const max = k.maxContains
  if (max === undefined) fail(st, "contains", { minContains: min }, `must contain at least ${min} valid item(s)`)
  else {
    const message = `must contain at least ${min} and no more than ${max} valid item(s)`
    fail(st, "contains", { minContains: min, maxContains: max }, message)
  }
  return false
}

/** Counts matching items as Ajv's `contains` loop does; true when the count is within the limits. */
const countContains = (schema: SNode, k: ArrKw, data: readonly unknown[], st: State): boolean => {
  const { minContains: min, maxContains: max } = k
  let count = 0
  let valid = min === 0
  for (let i = 0; i < data.length; i++) {
    CONTAINS_STEP.key = i
    if (!sub(schema, data[i], st, CONTAINS_STEP)) continue
    count++
    if (max !== undefined && count > max) return false
    if (count >= min) valid = true
    if (max === undefined && valid) return true
  }
  return valid
}

/** An always-valid `contains` schema: only the number of items counts. */
const countOk = (k: ArrKw, n: number): boolean =>
  n >= k.minContains && (k.maxContains === undefined || n <= k.maxContains)

const containsOk = (k: ArrKw, data: readonly unknown[], st: State): boolean => {
  const schema = k.contains
  const { minContains: min, maxContains: max } = k
  if (schema === null || (max === undefined && min === 0)) return true
  if (max !== undefined && min > max) return containsError(k, st)
  if (schema.kind === K_TRUE) return countOk(k, data.length) || containsError(k, st)
  const before = st.errors.length
  st.composite++
  const valid = countContains(schema, k, data, st)
  st.composite--
  if (!valid) return containsError(k, st)
  if (st.collect) st.errors.length = before
  return true
}

/** Ajv's indexed duplicate search for primitive item types (strings get a suffix when several types are allowed). */
const duplicateIndexed = (k: ArrKw, data: readonly unknown[]): readonly [number, number] | null => {
  const indices: Record<string, unknown> = {}
  for (let i = data.length; i--;) {
    const item = data[i]
    if (!typeOk(k.uniqueTypes, item)) continue
    const key = typeof item === "string" && k.uniqueTypeCount > 1 ? `${item}_` : String(item)
    const j: unknown = indices[key]
    if (typeof j === "number") return [i, j]
    indices[key] = i
  }
  return null
}

const duplicateDeep = (data: readonly unknown[]): readonly [number, number] | null => {
  for (let i = data.length; i--;) for (let j = i; j--;) if (equal(data[i], data[j])) return [i, j]
  return null
}

const uniqueOk = (k: ArrKw, data: readonly unknown[], st: State): boolean => {
  if (!k.unique || data.length < 2) return true
  const dup = k.uniqueTypes !== 0 ? duplicateIndexed(k, data) : duplicateDeep(data)
  if (dup === null) return true
  if (st.collect) {
    const [i, j] = dup
    fail(st, "uniqueItems", { i, j }, `must NOT have duplicate items (items ## ${j} and ${i} are identical)`)
  }
  return false
}

/** Draft 4-2019: additionalItems, then the `items` tuple; 2020: the `prefixItems` tuple, then `items`. */
const firstOfSequence = (k: ArrKw, data: readonly unknown[], st: State): boolean =>
  k.addItemsFirst ? additionalItemsOk(k, data, st) && tupleOk(k, data, st) : tupleOk(k, data, st)

const secondOfSequence = (k: ArrKw, data: readonly unknown[], st: State): boolean =>
  k.addItemsFirst || additionalItemsOk(k, data, st)

const additionalFirstOk = (k: ArrKw, data: readonly unknown[], st: State): boolean =>
  !k.addItemsFirst || additionalItemsOk(k, data, st)

const ARRAY_CHECKS: readonly Check<ArrKw, readonly unknown[]>[] = [
  maxItemsOk,
  minItemsOk,
  additionalFirstOk,
  tupleOk,
  secondOfSequence,
  itemsOk,
  containsOk,
  uniqueOk,
]

/** The array group of `node` for an array value. */
export const arrayGroup = (node: SNode, k: ArrKw, data: readonly unknown[], st: State): boolean => {
  if (!st.collect || !st.allErrors) return arrayFast(node, k, data, st)
  const valid = allPass(ARRAY_CHECKS, k, data, st)
  return unevaluatedItemsOk(node, k, data, st) && valid
}

/**
 * Without allErrors, Ajv nests the keywords after a tuple in `if (valid)`, where `valid` is assigned only when the
 * array reaches the first non-trivial tuple schema: a shorter array skips the rest of the group (and passes it).
 */
const afterTuple = (node: SNode, k: ArrKw, data: readonly unknown[], st: State): boolean =>
  (data.length <= k.tupleFirst && !st.allErrors) ||
  (secondOfSequence(k, data, st) &&
    itemsOk(k, data, st) &&
    containsOk(k, data, st) &&
    uniqueOk(k, data, st) &&
    unevaluatedItemsOk(node, k, data, st))

const arrayFast = (node: SNode, k: ArrKw, data: readonly unknown[], st: State): boolean =>
  maxItemsOk(k, data, st) && minItemsOk(k, data, st) && firstOfSequence(k, data, st) && afterTuple(node, k, data, st)
