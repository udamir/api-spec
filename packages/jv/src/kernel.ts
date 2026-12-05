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
  if (st.programs !== null) return located(node, data, st, step)
  return pathed(node, data, st, step)
}

/**
 * Validates a subschema at its code location below the current one, when evaluated properties are replayed: a step
 * (its segment; paths move as usual) or a plain segment (`not`, `if`, `$ref`, `->`: same data, no path).
 */
export const located = (node: SNode, data: unknown, st: State, at: Step | string): boolean => {
  const loc = st.loc
  st.loc = `${loc}/${typeof at === "string" ? at : at.seg}`
  const valid = typeof at === "string" ? kernel.validate(node, data, st) : pathed(node, data, st, at)
  st.loc = loc
  return valid
}

/** `propertyNames` validates the key as data one level down, without a data path segment (Ajv's subschema `data`). */
const isNamesStep = (step: Step): boolean => step.key === null && step.seg === "propertyNames"

const pathed = (node: SNode, data: unknown, st: State, step: Step): boolean => {
  if (!st.collect) return kernel.validate(node, data, st)
  st.spath.push(step.seg)
  const key = step.key
  const level = key !== null || isNamesStep(step)
  if (key !== null) {
    st.dpath.push(key)
    st.dynamic.push(step.dynamic)
    st.dkeys.push(key)
  }
  if (level) st.dvals.push(data)
  const ok = kernel.validate(node, data, st)
  if (level) st.dvals.pop()
  if (key !== null) {
    st.dpath.pop()
    st.dynamic.pop()
    st.dkeys.pop()
  }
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
