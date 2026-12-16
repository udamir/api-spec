// References. In the resolved tree (document mode) a `$ref` is replaced by its target, so the target is
// validated in place. For standalone schemas (`refPaths`), a target without references inside is inlined (error
// schema paths then start at the `$ref` string) and calls any other target as a separate function: the callee starts
// a fresh error context (schema paths from `#`, not composite) and the caller appends its errors.

import { evaluatedItemsOf, evaluatedOf, runOps } from "../evaluation/run.ts"
import { kernel, located } from "../runtime/kernel.ts"
import { itemAt } from "../core/base.ts"
import type { AnyKw, DynamicRef, SNode } from "../compile/node.ts"
import type { State } from "../runtime/state.ts"

/** A call of a separately compiled schema function (fresh variable frame, evaluation read back after it). */
export const callFunction = (target: SNode, data: unknown, st: State): boolean => {
  if (st.programs === null) return callBody(target, data, st)
  const { slots, loc } = st
  st.slots = new Map()
  st.loc = ""
  const valid = callBody(target, data, st)
  const prog = st.programs.find(target, target, "")
  st.callee = evaluatedOf(prog, st)
  st.calleeItems = evaluatedItemsOf(prog, st)
  st.slots = slots
  st.loc = loc
  return valid
}

const callBody = (target: SNode, data: unknown, st: State): boolean => {
  const env = st.env
  st.env = target
  if (!st.collect) {
    const valid = kernel.validate(target, data, st)
    st.env = env
    return valid
  }
  const { errors, composite, spath, propertyName, fnDepth, fnLevel } = st
  st.fnDepth = st.dpath.length
  st.fnLevel = st.dvals.length - 1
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
  st.fnDepth = fnDepth
  st.fnLevel = fnLevel
  st.returned = false
  st.env = env
  for (const error of calleeErrors) errors.push(error)
  return valid
}

/** A `K_REF` node: validates the target in place (resolved tree), inlined, or as a called function. */
export const validateRef = (node: SNode, data: unknown, st: State): boolean => {
  const target = st.source.target(node)
  if (!st.refPaths) return kernel.validate(target, data, st)
  if (!node.inline) return calledRef(target, data, st)
  if (!st.collect) return inlined(target, data, st)
  const spath = st.spath
  st.spath = [node.ref]
  const valid = inlined(target, data, st)
  st.spath = spath
  return valid
}

/** The inlined target, at its own code location when evaluated properties are replayed. */
const inlined = (target: SNode, data: unknown, st: State): boolean =>
  st.programs === null ? kernel.validate(target, data, st) : located(target, data, st, "->")

/** A called `$ref`; when the call passes, the callee's evaluated properties are merged. */
const calledRef = (target: SNode, data: unknown, st: State): boolean => {
  const prog = st.prog
  const valid = callFunction(target, data, st)
  if (valid && prog !== null) runOps(prog.ref, st)
  return valid
}

/** Registers the node's `$dynamicAnchor`/`$recursiveAnchor` names; the first registration of a call wins. */
export const registerAnchors = (anchors: readonly string[], node: SNode, st: State): void => {
  for (const name of anchors) if (!st.anchors.has(name)) st.anchors.set(name, node)
}

/** `$dynamicRef`/`$recursiveRef`: the registered anchor if known at compile time, else the current function. */
export const dynamicRefsOk = (a: AnyKw, data: unknown, st: State): boolean => {
  const refs = a.dynRefs
  if (refs === null) return true
  let valid = true
  for (let i = 0; i < refs.length; i++) {
    if (dynamicRefOk(itemAt(refs, i), i, data, st)) continue
    if (!st.collect || !st.allErrors) return false
    valid = false
  }
  return valid
}

/** One dynamic reference; a passing call merges the callee's evaluated properties at its site (replay). */
const dynamicRefOk = (ref: DynamicRef, index: number, data: unknown, st: State): boolean => {
  const registered = ref.known ? st.anchors.get(ref.anchor) : undefined
  const target = registered ?? st.env
  /* v8 ignore next -- the current function is set before every validation */
  if (target === null) return true
  const sites = st.prog?.dynamic[index]
  if (!callFunction(target, data, st)) return false
  if (sites !== undefined) runOps(registered === undefined ? sites[1] : sites[0], st)
  return true
}
