// Composites decided by a verdict run in the error pass. `anyOf`, `oneOf` and `contains` build the errors of failing
// branches (or items) and drop them all when the keyword passes, which in a valid document is nearly always. In the
// error pass such a keyword first runs without collecting errors; only when it fails does it run again collecting them.
// The rerun collects throughout (no nested verdict runs), so a failing keyword costs at most one extra verdict run.
//
// A verdict run decides a branch exactly when the branch's outcome does not depend on errors reported before it: no
// `errorMessage` below it in the same function (its messages take errors of the current function by data path and
// schema path), none with child messages (`properties`, `items`) in a called function either, no `$dynamicRef`/
// `$recursiveRef` (their targets are known only at run time), no `discriminator` (it validates the branches as the
// document overlay presents them), and no replay of evaluated properties. Without `errorMessage` anywhere in the
// schema (no error count decides validity) every composite qualifies and nothing is walked.

import { K_NORMAL, K_REF } from "../core/constants.ts"
import type { NodeSource, SNode } from "../compile/node.ts"
import { childrenOf } from "../evaluation/replay.ts"
import type { State } from "./state.ts"

/** Memo states of `quietMemo` per `refPaths` setting (two bits each). */
const UNKNOWN = 0
const QUIET = 1
const LOUD = 2

/** `errorMessage` as described above, a dynamic reference, or a `discriminator` (its branches are viewed apart). */
const blocks = (node: SNode, called: boolean): boolean => {
  const em = node.em
  if (em !== null && (!called || (em.props ?? em.items) !== null)) return true
  return (node.any !== null && node.any.dynRefs !== null) || (node.obj !== null && node.obj.discr !== null)
}

/** True when no subschema reachable from `roots` blocks a verdict run (see above). */
export const quietFrom = (source: NodeSource, roots: readonly SNode[], refPaths: boolean): boolean => {
  const local = new Set<SNode>()
  const inCalls = new Set<SNode>()
  const stack: SNode[] = [...roots]
  const called: boolean[] = roots.map(() => false)
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    const inCall = called.pop() === true
    const visited = inCall ? inCalls : local
    if (visited.has(node)) continue
    visited.add(node)
    if (node.kind === K_REF) {
      stack.push(source.target(node))
      called.push(inCall || (refPaths && !node.inline))
    }
    if (node.kind !== K_NORMAL) continue
    if (blocks(node, inCall)) return false
    for (const child of childrenOf(node)) {
      stack.push(child)
      called.push(inCall)
    }
  }
  return true
}

const shiftOf = (st: State): number => (st.refPaths ? 2 : 0)

/** True when `memo` holds the state for the current `refPaths` setting. */
export const known = (st: State, memo: number): boolean => ((memo >> shiftOf(st)) & 3) !== UNKNOWN

/** `memo` with the state for the current `refPaths` setting. */
export const remember = (st: State, memo: number, quiet: boolean): number =>
  memo | ((quiet ? QUIET : LOUD) << shiftOf(st))

/** True when `memo` allows a verdict run. */
export const isQuiet = (st: State, memo: number): boolean => ((memo >> shiftOf(st)) & 3) === QUIET

/** The error pass may decide a composite by a verdict run: not inside a rerun, no replay; `errorMessage` checked. */
export const mayDecide = (st: State): boolean => st.collect && st.rebuilding === 0 && st.programs === null

/**
 * Runs `run` as a verdict (no errors, no allErrors); when it fails, runs it again collecting errors, without nested
 * verdict runs. The keyword's outcome either way.
 */
export const decide = <K, D>(run: (k: K, data: D, st: State) => boolean, k: K, data: D, st: State): boolean => {
  const allErrors = st.allErrors
  st.collect = false
  st.allErrors = false
  const valid = run(k, data, st)
  st.collect = true
  st.allErrors = allErrors
  if (valid) return true
  st.rebuilding++
  const rebuilt = run(k, data, st)
  st.rebuilding--
  return rebuilt
}
