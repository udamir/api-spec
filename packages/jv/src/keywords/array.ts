// The array keyword group, in evaluation order: maxItems, minItems, additionalItems + items (draft 4-2019) or
// prefixItems + items (2020), contains (with minContains/maxContains from 2019-09), uniqueItems, unevaluatedItems.

import { itemAt } from "../core/base.ts"
import { K_FALSE, K_TRUE } from "../core/constants.ts"
import { typeOk } from "./data-type.ts"
import { runOps } from "../evaluation/run.ts"
import { sub } from "../runtime/kernel.ts"
import { unevaluatedItemsOk } from "./unevaluated.ts"
import { duplicatePair } from "./unique.ts"
import type { ArrKw, SNode } from "../compile/node.ts"
import { fail, type State } from "../runtime/state.ts"
import { CONTAINS_STEP, ITEMS_STEP } from "../runtime/steps.ts"
import { decide, isQuiet, known, mayDecide, quietFrom, remember } from "../runtime/verdict.ts"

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

/** Counts matching items over the whole array; true when the count is within the limits. */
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
  return quietContains(schema, k, st) ? decide(containsRun, k, data, st) : containsRun(k, data, st)
}

/** The error pass may decide `contains` by a verdict run (verdict.ts). */
const quietContains = (schema: SNode, k: ArrKw, st: State): boolean => {
  if (!mayDecide(st)) return false
  if (!st.counted) return true
  if (!known(st, k.containsQuiet))
    k.containsQuiet = remember(st, k.containsQuiet, quietFrom(st.source, [schema], st.refPaths))
  return isQuiet(st, k.containsQuiet)
}

/** The `contains` loop and error (the schema is not always valid and the limits can be met). */
const containsRun = (k: ArrKw, data: readonly unknown[], st: State): boolean => {
  const schema = k.contains
  /* v8 ignore next -- checked by containsOk */
  if (schema === null) return true
  const before = st.errors.length
  st.composite++
  const valid = countContains(schema, k, data, st)
  st.composite--
  if (!valid) return containsError(k, st)
  if (st.collect) st.errors.length = before
  return true
}

/** Up to this length the typed duplicate search compares pairs instead of building an index. */
const TYPED_PAIRWISE = 16

/**
 * The indexed duplicate search for primitive item types: from the last item down, the first item whose index key
 * was seen at a later index, with the smallest such index. The key is the item as a string, with a suffix for strings
 * when several types are allowed; keys live in a plain object, where `__proto__` is never found.
 */
const duplicateIndexed = (k: ArrKw, data: readonly unknown[]): readonly [number, number] | null =>
  data.length <= TYPED_PAIRWISE ? duplicateTyped(k, data) : duplicateByIndex(k, data)

const duplicateByIndex = (k: ArrKw, data: readonly unknown[]): readonly [number, number] | null => {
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

/**
 * The same pair by comparing items: keys are equal exactly for equal items of one type (`NaN` with `NaN`, `0` with
 * `-0`), since string keys of several types end with the suffix and no other key does, and `String` is one-to-one on
 * numbers apart from those two.
 */
const duplicateTyped = (k: ArrKw, data: readonly unknown[]): readonly [number, number] | null => {
  const proto = k.uniqueTypeCount === 1
  for (let i = data.length - 1; i >= 0; i--) {
    const item = data[i]
    if (!typeOk(k.uniqueTypes, item) || (proto && item === "__proto__")) continue
    const j = laterEqual(k, data, i)
    if (j >= 0) return [i, j]
  }
  return null
}

/** The smallest index after `i` holding an item of the allowed types equal to item `i` (-1: none). */
const laterEqual = (k: ArrKw, data: readonly unknown[], i: number): number => {
  const item = data[i]
  for (let j = i + 1; j < data.length; j++) {
    const other = data[j]
    if ((other === item || (other !== other && item !== item)) && typeOk(k.uniqueTypes, other)) return j
  }
  return -1
}

const uniqueOk = (k: ArrKw, data: readonly unknown[], st: State): boolean => {
  if (!k.unique || data.length < 2) return true
  const dup = k.uniqueTypes !== 0 ? duplicateIndexed(k, data) : duplicatePair(data)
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

/** allErrors: every array keyword up to uniqueItems runs. */
const allArrayOk = (k: ArrKw, data: readonly unknown[], st: State): boolean => {
  const max = maxItemsOk(k, data, st)
  const min = minItemsOk(k, data, st)
  const additional = additionalFirstOk(k, data, st)
  const tuple = tupleOk(k, data, st)
  const second = secondOfSequence(k, data, st)
  const items = itemsOk(k, data, st)
  const contains = containsOk(k, data, st)
  return uniqueOk(k, data, st) && max && min && additional && tuple && second && items && contains
}

/** The array group of `node` for an array value. */
export const arrayGroup = (node: SNode, k: ArrKw, data: readonly unknown[], st: State): boolean => {
  if (!st.collect || !st.allErrors) return arrayFast(node, k, data, st)
  const valid = allArrayOk(k, data, st)
  return unevaluatedItemsOk(node, k, data, st) && valid
}

/**
 * Without allErrors, the keywords after a tuple run only when the array reaches the first non-trivial tuple schema:
 * a shorter array skips the rest of the group and passes it (intended, so results match the reference evaluator).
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
