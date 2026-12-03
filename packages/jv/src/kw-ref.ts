// References. In Spectral's resolved tree (document mode) a `$ref` is replaced by its target, so the target is
// validated in place. For standalone schemas (`refPaths`), Ajv inlines a target without references inside (error
// schema paths then start at the `$ref` string) and calls any other target as a separate function: the callee starts
// a fresh error context (schema paths from `#`, not composite) and the caller appends its errors.

import { kernel } from "./kernel.ts"
import type { AnyKw, SNode } from "./node.ts"
import type { State } from "./state.ts"

/** Ajv's call of a separately compiled function (`callRef`). */
export const callFunction = (target: SNode, data: unknown, st: State): boolean => {
  const env = st.env
  st.env = target
  if (!st.collect) {
    const valid = kernel.validate(target, data, st)
    st.env = env
    return valid
  }
  const { errors, composite, spath, propertyName } = st
  st.errors = []
  st.composite = 0
  st.returned = false
  st.spath = ["#"]
  st.propertyName = undefined
  const valid = kernel.validate(target, data, st)
  const calleeErrors = st.errors
  st.errors = errors
  st.composite = composite
  st.spath = spath
  st.propertyName = propertyName
  st.returned = false
  st.env = env
  for (const error of calleeErrors) errors.push(error)
  return valid
}

/** A `K_REF` node: validates the target as the resolved tree or as Ajv would. */
export const validateRef = (node: SNode, data: unknown, st: State): boolean => {
  const target = st.source.target(node)
  if (!st.refPaths || (node.inline && !st.collect)) return kernel.validate(target, data, st)
  if (!node.inline) return callFunction(target, data, st)
  const spath = st.spath
  st.spath = [node.ref]
  const valid = kernel.validate(target, data, st)
  st.spath = spath
  return valid
}

/** Registers the node's `$dynamicAnchor`/`$recursiveAnchor` names; the first registration of a call wins. */
export const registerAnchors = (anchors: readonly string[], node: SNode, st: State): void => {
  for (const name of anchors) if (!st.anchors.has(name)) st.anchors.set(name, node)
}

/** `$dynamicRef`/`$recursiveRef`: the registered anchor if Ajv knew it at compile time, else the current function. */
export const dynamicRefsOk = (a: AnyKw, data: unknown, st: State): boolean => {
  const refs = a.dynRefs
  if (refs === null) return true
  let valid = true
  for (const ref of refs) {
    const registered = ref.known ? st.anchors.get(ref.anchor) : undefined
    const target = registered ?? st.env
    /* v8 ignore next -- the current function is set before every validation */
    if (target === null) continue
    if (callFunction(target, data, st)) continue
    if (!st.collect || !st.allErrors) return false
    valid = false
  }
  return valid
}
