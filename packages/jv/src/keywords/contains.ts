// When `contains` is compiled and run (shared by the interpreter, the compile-issue walk and the evaluation replay).

import type { ArrKw } from "../compile/node.ts"

/** `contains` runs unless it is ignored (`minContains: 0` without a maximum) or always fails (min > max). */
export const containsRuns = (r: ArrKw): boolean => {
  const { minContains: min, maxContains: max } = r
  return !(max === undefined && min === 0) && !(max !== undefined && min > max)
}
