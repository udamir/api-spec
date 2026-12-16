// The interpreter: validates a value against a prepared node, in the keyword evaluation order (type check, then the
// keyword groups any, number, string, array, object) and with its short-circuit rules: without allErrors, a group
// stops at its first failing keyword and later groups are skipped; a single-type schema with keywords of that type
// checks the type in the group (`deferred`) instead of upfront.

import { isObject } from "../core/base.ts"
import { K_FALSE, K_NORMAL, K_REF, T_ARRAY, T_NUMBER, T_OBJECT, T_STRING } from "../core/constants.ts"
import { typeError, typeOk } from "../keywords/data-type.ts"
import { kernel } from "./kernel.ts"
import { anyGroup } from "../keywords/any.ts"
import { applyErrorMessage } from "../keywords/error-message.ts"
import { arrayGroup } from "../keywords/array.ts"
import { objectGroup } from "../keywords/object.ts"
import { validateRef } from "../keywords/ref.ts"
import { numberGroup, stringGroup } from "../keywords/scalar.ts"
import type { SNode } from "../compile/node.ts"
import { overflow } from "./overflow.ts"
import { fail, type State } from "./state.ts"

/** The value does not have the group's type: a single-type schema reports its type error here. */
const wrongType = (node: SNode, bit: number, st: State): boolean => {
  if (node.deferred !== bit) return true
  if (st.collect) typeError(node, st)
  return false
}

const numberStage = (node: SNode, data: unknown, st: State): boolean => {
  const k = node.num
  if (k === null) return true
  return typeof data === "number" ? numberGroup(k, data, st) : wrongType(node, T_NUMBER, st)
}

const stringStage = (node: SNode, data: unknown, st: State): boolean => {
  const k = node.str
  if (k === null) return true
  return typeof data === "string" ? stringGroup(k, data, st) : wrongType(node, T_STRING, st)
}

const arrayStage = (node: SNode, data: unknown, st: State): boolean => {
  const k = node.arr
  if (k === null) return true
  return Array.isArray(data) ? arrayGroup(node, k, data, st) : wrongType(node, T_ARRAY, st)
}

const objectStage = (node: SNode, data: unknown, st: State): boolean => {
  const k = node.obj
  if (k === null) return true
  if (isObject(data)) return objectGroup(node, k, data, st)
  return wrongType(node, T_OBJECT, st)
}

/** Every group runs (allErrors in the error pass). */
const allStages = (node: SNode, data: unknown, st: State, valid: boolean): boolean => {
  const any = node.any === null || anyGroup(node, node.any, data, st)
  const num = numberStage(node, data, st)
  const str = stringStage(node, data, st)
  const arr = arrayStage(node, data, st)
  return objectStage(node, data, st) && valid && any && num && str && arr
}

/** The upfront type check; in a composite rule the "any" group still runs after a type error. */
const upfrontOk = (node: SNode, data: unknown, st: State): boolean => {
  if (!node.upfront || typeOk(node.types, data)) return true
  if (st.collect) typeError(node, st)
  return false
}

/** After an upfront type error in a composite rule, the "any" group still runs (its errors are kept). */
const afterTypeError = (node: SNode, data: unknown, st: State): false => {
  if (st.collect && !st.returned && node.any !== null) anyGroup(node, node.any, data, st)
  return false
}

const keywordsOk = (node: SNode, data: unknown, st: State): boolean => {
  const typed = upfrontOk(node, data, st)
  if (st.collect && st.allErrors) return allStages(node, data, st, typed)
  if (!typed) return afterTypeError(node, data, st)
  if (node.any !== null && !anyGroup(node, node.any, data, st)) return false
  return (
    numberStage(node, data, st) &&
    stringStage(node, data, st) &&
    arrayStage(node, data, st) &&
    objectStage(node, data, st)
  )
}

/** The keywords, then `errorMessage` (a post keyword, run after all others) in the error pass. */
const validateNode = (node: SNode, data: unknown, st: State): boolean => {
  const valid = keywordsOk(node, data, st)
  if (node.em !== null && st.collect) applyErrorMessage(node.em, data, st)
  return valid
}

/** Validates `data` against `node`; in a counted error pass, valid means no new error (error count unchanged). */
export const validate = (node: SNode, data: unknown, st: State): boolean => {
  if (++st.depth > st.maxDepth) throw overflow()
  const valid = st.programs === null ? counted(node, data, st) : withProgram(node, data, st, st.programs)
  st.depth--
  return valid
}

/** Validates with the node's evaluated-properties program current (eval-props.ts). */
const withProgram = (node: SNode, data: unknown, st: State, programs: State["programs"] & object): boolean => {
  const outer = st.prog
  st.prog = programs.find(node, st.env, st.loc)
  const valid = counted(node, data, st)
  st.prog = outer
  return valid
}

const counted = (node: SNode, data: unknown, st: State): boolean => {
  if (!st.counted || !st.collect) return validateKind(node, data, st)
  const before = st.errors.length
  validateKind(node, data, st)
  return st.errors.length === before
}

const validateKind = (node: SNode, data: unknown, st: State): boolean => {
  const kind = node.kind
  if (kind === K_NORMAL) return validateNode(node, data, st)
  if (kind === K_REF) return validateRef(node, data, st)
  if (kind !== K_FALSE) return true
  if (st.collect) fail(st, "false schema", {}, "boolean schema is false")
  return false
}

kernel.validate = validate
