// The interpreter: validates a value against a prepared node, in Ajv's order (type check, then the keyword groups
// any, number, string, array, object) and with Ajv's short-circuit rules: without allErrors, a group stops at its
// first failing keyword and later groups are skipped; a single-type schema with keywords of that type checks the
// type in the group (`deferred`) instead of upfront.

import { isObject } from "@fast-lint/core"
import { K_FALSE, K_NORMAL, K_REF, T_ARRAY, T_NUMBER, T_OBJECT, T_STRING } from "./constants.ts"
import { typeError, typeOk } from "./datatype.ts"
import { kernel } from "./kernel.ts"
import { anyGroup } from "./kw-any.ts"
import { arrayGroup } from "./kw-array.ts"
import { objectGroup } from "./kw-object.ts"
import { validateRef } from "./kw-ref.ts"
import { numberGroup, stringGroup } from "./kw-scalar.ts"
import type { SNode } from "./node.ts"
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

/** The upfront type check; in a composite rule Ajv still runs the "any" group after a type error. */
const upfrontOk = (node: SNode, data: unknown, st: State): boolean => {
  if (!node.upfront || typeOk(node.types, data)) return true
  if (st.collect) typeError(node, st)
  return false
}

/** After an upfront type error in a composite rule, Ajv still runs the "any" group (its errors are kept). */
const afterTypeError = (node: SNode, data: unknown, st: State): false => {
  if (st.collect && !st.returned && node.any !== null) anyGroup(node, node.any, data, st)
  return false
}

const validateNode = (node: SNode, data: unknown, st: State): boolean => {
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

/** Validates `data` against `node`. */
export const validate = (node: SNode, data: unknown, st: State): boolean => {
  const kind = node.kind
  if (kind === K_NORMAL) return validateNode(node, data, st)
  if (kind === K_REF) return validateRef(node, data, st)
  if (kind !== K_FALSE) return true
  if (st.collect) fail(st, "false schema", {}, "boolean schema is false")
  return false
}

kernel.validate = validate
