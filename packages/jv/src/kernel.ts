// The interpreter's recursion entry, set by `validate.ts` when it loads. Keyword modules call subschemas through it,
// which keeps the module graph acyclic.

import { K_TRUE, SCOPE_NONE } from "./constants.ts"
import type { SNode, Step } from "./node.ts"
import type { State } from "./state.ts"

export interface Kernel {
  validate(node: SNode, data: unknown, st: State): boolean
}

/* v8 ignore next -- replaced by validate.ts before any validation runs */
const unset = (): boolean => true

export const kernel: Kernel = { validate: unset }

/** Validates a subschema reached through `step` (schema segments, data key). Paths move in the error pass only. */
export const sub = (node: SNode, data: unknown, st: State, step: Step): boolean => {
  if (node.kind === K_TRUE) return true
  if (!step.scoped && st.scope !== SCOPE_NONE) return unscoped(node, data, st, step)
  if (!st.collect) return kernel.validate(node, data, st)
  st.spath.push(step.seg)
  const key = step.key
  if (key !== null) st.dpath.push(key)
  const ok = kernel.validate(node, data, st)
  if (key !== null) st.dpath.pop()
  st.spath.pop()
  return ok
}

const unscoped = (node: SNode, data: unknown, st: State, step: Step): boolean => {
  const scope = st.scope
  st.scope = SCOPE_NONE
  const valid = sub(node, data, st, step)
  st.scope = scope
  return valid
}
