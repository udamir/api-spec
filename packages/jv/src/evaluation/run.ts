// The run-time side of eval-props.ts: the evaluated-properties and evaluated-items variables of the current
// function, keyed by code location (`st.loc` plus the variable's relative location and id), and the operations run
// on them. Items variables compare with JavaScript's `>` (`undefined` and `true` included).

import {
  OP_DECLARE,
  OP_DECLARE_CALL,
  OP_ITEMS,
  SlotRef,
  type Evaluation,
  type ItemsEvaluation,
  type Op,
  type PropsProgram,
} from "./ops.ts"
import type { State } from "../runtime/state.ts"

const slotKey = (st: State, ref: SlotRef): string => `${st.loc}${ref.rel}#${ref.id}`

const keyObject = (keys: Iterable<string>): Record<string, true> => {
  const out: Record<string, true> = {}
  for (const key of keys) Reflect.set(out, key, true)
  return out
}

const fromKeys = (keys: readonly string[] | null): unknown => (keys === null ? true : keyObject(keys))

/** `to || {}` with the keys set (`to` is not `true`). */
const withKeys = (to: unknown, keys: readonly string[]): unknown => {
  const out: unknown = to || {}
  for (const key of keys) Reflect.set(Object(out), key, true)
  return out
}

/** Merges static keys (`null`: all) or another variable into a properties variable. */
const merge = (st: State, op: Op, to: unknown): unknown => {
  if (op.from === null) return op.keys === null ? true : withKeys(to, op.keys)
  const from = st.slots.get(slotKey(st, op.from))
  if (from === undefined) return to
  if (from === true) return true
  const out: unknown = to || {}
  Object.assign(Object(out), from)
  return out
}

/** JavaScript's `a > b` on item counts (numbers, `true`, `undefined`). */
export const greater = (a: unknown, b: unknown): boolean => Number(a) > Number(b)

const countOf = (keys: readonly string[] | null): unknown => (keys === null ? true : Number(keys[0]))

/** Items: `to = from === true ? true : to > from ? to : from` (a variable merge skips an undefined `from`). */
const mergeItems = (st: State, op: Op, to: unknown): unknown => {
  const from = op.from === null ? countOf(op.keys) : st.slots.get(slotKey(st, op.from))
  if (op.from !== null && from === undefined) return to
  if (from === true) return true
  return greater(to, from) ? to : from
}

const runItemsOp = (st: State, op: Op, kind: number): void => {
  const key = slotKey(st, op.slot)
  if (kind === OP_DECLARE) st.slots.set(key, countOf(op.keys))
  else if (kind === OP_DECLARE_CALL) st.slots.set(key, st.calleeItems)
  else {
    const to = st.slots.get(key)
    if (to !== true) st.slots.set(key, mergeItems(st, op, to))
  }
}

const runOp = (st: State, op: Op): void => {
  if (op.kind >= OP_ITEMS) return runItemsOp(st, op, op.kind - OP_ITEMS)
  const key = slotKey(st, op.slot)
  if (op.kind === OP_DECLARE) st.slots.set(key, fromKeys(op.keys))
  else if (op.kind === OP_DECLARE_CALL) st.slots.set(key, st.callee)
  else {
    const to = st.slots.get(key)
    if (to !== true) st.slots.set(key, merge(st, op, to))
  }
}

/** Runs the operations of one keyword point. */
export const runOps = (ops: readonly Op[], st: State): void => {
  for (const op of ops) runOp(st, op)
}

/** The `TypeError` of a write to an undefined variable (intended behaviour, not a failure of the interpreter). */
export class ReplayTypeError extends TypeError {}

/** `patternProperties` marks a matching key (`props[key] = true`; throws on an undefined variable). */
export const markKey = (st: State, slot: SlotRef, key: string): void => {
  const props = st.slots.get(slotKey(st, slot))
  if (props === undefined) throw new ReplayTypeError(`Cannot set properties of undefined (setting '${key}')`)
  if (props !== true) Reflect.set(Object(props), key, true)
}

/** The evaluated properties after a call of the function whose program is `prog` (frame still current). */
export const evaluatedOf = (prog: PropsProgram | null, st: State): unknown => {
  const final = prog?.final
  if (final instanceof SlotRef) return st.slots.get(slotKey(st, final))
  if (final === undefined || final === true || prog === null || prog === undefined) return final
  prog.staticValue ??= keyObject(final)
  return prog.staticValue
}

/** The evaluated items after a call of the function whose program is `prog` (frame still current). */
export const evaluatedItemsOf = (prog: PropsProgram | null, st: State): unknown => {
  const final = prog?.finalItems
  return final instanceof SlotRef ? st.slots.get(slotKey(st, final)) : final
}

/** Whether `unevaluatedProperties` takes `key` as evaluated in the state it reads. */
export const evaluatedKey = (state: Evaluation, st: State, key: string): boolean => {
  if (state === undefined) return false
  if (state === true) return true
  if (!(state instanceof SlotRef)) return state.has(key)
  const props = st.slots.get(slotKey(st, state))
  return props === true || (Boolean(props) && Boolean(Reflect.get(Object(props), key)))
}

/** The items `unevaluatedItems` reads: the static count (or 0) at compile time, the variable's value at run time. */
export const evaluatedItems = (state: ItemsEvaluation, st: State): unknown =>
  state instanceof SlotRef ? st.slots.get(slotKey(st, state)) : (state ?? 0)
