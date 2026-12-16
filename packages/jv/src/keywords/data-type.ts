// Data type checks (any JavaScript number is a number, NaN and Infinity included) and type errors.

import { T_ARRAY, T_BOOLEAN, T_INTEGER, T_NULL, T_NUMBER, T_OBJECT, T_STRING } from "../core/constants.ts"
import type { SNode } from "../compile/node.ts"
import { fail, type State } from "../runtime/state.ts"

const objectBits = (data: object | null): number => {
  if (data === null) return T_NULL
  return Array.isArray(data) ? T_ARRAY : T_OBJECT
}

/** The integer test: no fraction; Infinity and -Infinity count, NaN does not. */
const isInteger = (n: number): boolean => Number.isInteger(n) || n === Infinity || n === -Infinity

/** True when `data` has one of the JSON types in `bits`; integers are numbers without a fraction. */
export const typeOk = (bits: number, data: unknown): boolean => {
  if (typeof data === "string") return (bits & T_STRING) !== 0
  if (typeof data === "number") return (bits & T_NUMBER) !== 0 || ((bits & T_INTEGER) !== 0 && isInteger(data))
  if (typeof data === "boolean") return (bits & T_BOOLEAN) !== 0
  return typeof data === "object" && (bits & objectBits(data)) !== 0
}

/** Reports the type error of `node`. */
export const typeError = (node: SNode, st: State): void => {
  fail(st, "type", { type: node.typeRaw }, `must be ${String(node.typeRaw)}`)
}
