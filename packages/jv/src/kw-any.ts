// The keyword group without a data type, in Ajv's order: `$dynamicAnchor`/`$recursiveAnchor`, `$dynamicRef`/
// `$recursiveRef`, `$ref` (with siblings), const, enum, not, anyOf, oneOf, allOf, if/then/else.

import { itemAt } from "@fast-lint/core"
import { K_TRUE, SCOPE_NONE } from "./constants.ts"
import { equal } from "./equal.ts"
import { kernel, sub } from "./kernel.ts"
import { dynamicRefsOk, registerAnchors } from "./kw-ref.ts"
import type { AnyKw, SNode, Step } from "./node.ts"
import { allPass, append, fail, type Check, type State } from "./state.ts"
import { ELSE_STEP, THEN_STEP } from "./steps.ts"

const matches = (expected: unknown, data: unknown): boolean =>
  expected !== null && typeof expected === "object" ? equal(data, expected) : expected === data

const constOk = (a: AnyKw, data: unknown, st: State): boolean => {
  if (!a.hasConst || matches(a.constVal, data)) return true
  if (st.collect) fail(st, "const", { allowedValue: a.constVal }, "must be equal to constant")
  return false
}

const enumOk = (a: AnyKw, data: unknown, st: State): boolean => {
  const values = a.enumVals
  if (values === null) return true
  for (const value of values) if (matches(value, data)) return true
  if (st.collect) fail(st, "enum", { allowedValues: values }, "must be equal to one of the allowed values")
  return false
}

/** `not`: the subschema runs without errors and without allErrors; readOnly/writeOnly relaxing stops there. */
const notOk = (a: AnyKw, data: unknown, st: State): boolean => {
  const schema = a.not
  if (schema === null) return true
  let valid = true
  if (schema.kind !== K_TRUE) {
    const { collect, allErrors, scope } = st
    st.collect = false
    st.allErrors = false
    st.scope = SCOPE_NONE
    valid = kernel.validate(schema, data, st)
    st.collect = collect
    st.allErrors = allErrors
    st.scope = scope
  }
  if (!valid) return true
  if (st.collect) fail(st, "not", {}, "must NOT be valid")
  return false
}

const anyOfOk = (a: AnyKw, data: unknown, st: State): boolean => {
  const branches = a.anyOf
  if (branches === null || a.anyOfSkip) return true
  const before = st.errors.length
  st.composite++
  let valid = false
  for (let i = 0; i < branches.length && (a.anyOfAll || !valid); i++)
    if (sub(itemAt(branches, i), data, st, itemAt(a.anyOfSteps, i))) valid = true
  st.composite--
  if (valid) {
    if (st.collect) st.errors.length = before
    return true
  }
  if (st.collect) append(st, "anyOf", {}, "must match a schema in anyOf")
  return false
}

/** The first two passing `oneOf` branches (-1 when none). */
const passingPair = (a: AnyKw, branches: readonly SNode[], data: unknown, st: State): readonly [number, number] => {
  let first = -1
  for (let i = 0; i < branches.length; i++) {
    if (!sub(itemAt(branches, i), data, st, itemAt(a.oneOfSteps, i))) continue
    if (first >= 0) return [first, i]
    first = i
  }
  return [first, -1]
}

/** `oneOf` stops at the second passing branch, as Ajv's nested code does; `passingSchemas` names both. */
const oneOfOk = (a: AnyKw, data: unknown, st: State): boolean => {
  const branches = a.oneOf
  if (branches === null) return true
  const before = st.errors.length
  st.composite++
  const [first, second] = passingPair(a, branches, data, st)
  st.composite--
  if (first >= 0 && second < 0) {
    if (st.collect) st.errors.length = before
    return true
  }
  if (st.collect) {
    const params = { passingSchemas: second < 0 ? null : [first, second] }
    append(st, "oneOf", params, "must match exactly one schema in oneOf")
  }
  return false
}

const allOfOk = (a: AnyKw, data: unknown, st: State): boolean => {
  const branches = a.allOf
  if (branches === null) return true
  const all = st.collect && st.allErrors
  let valid = true
  for (let i = 0; i < branches.length; i++) {
    if (sub(itemAt(branches, i), data, st, itemAt(a.allOfSteps, i))) continue
    if (!all) return false
    valid = false
  }
  return valid
}

const conditionHolds = (schema: SNode, data: unknown, st: State): boolean => {
  const { collect, allErrors } = st
  st.collect = false
  st.allErrors = false
  st.composite++
  const valid = kernel.validate(schema, data, st)
  st.composite--
  st.collect = collect
  st.allErrors = allErrors
  return valid
}

const clause = (schema: SNode | null): SNode | null => (schema === null || schema.kind === K_TRUE ? null : schema)

/** `if`: without `then` and `else` it is ignored; its error is added unless the failing clause ended the function. */
const ifOk = (a: AnyKw, data: unknown, st: State): boolean => {
  const condition = a.ifS
  if (condition === null) return true
  const thenS = clause(a.thenS)
  const elseS = clause(a.elseS)
  if (thenS === null && elseS === null) return true
  const holds = conditionHolds(condition, data, st)
  const schema = holds ? thenS : elseS
  if (schema === null) return true
  const step: Step = holds ? THEN_STEP : ELSE_STEP
  if (sub(schema, data, st, step)) return true
  if (st.collect && !st.returned) append(st, "if", { failingKeyword: step.seg }, `must match "${step.seg}" schema`)
  return false
}

const refsOk = (node: SNode, a: AnyKw, data: unknown, st: State): boolean => {
  if (a.anchors !== null) registerAnchors(a.anchors, node, st)
  if (!dynamicRefsOk(a, data, st)) return false
  return a.ref === null || kernel.validate(a.ref, data, st)
}

const valueOk = (a: AnyKw, data: unknown, st: State): boolean =>
  constOk(a, data, st) && enumOk(a, data, st) && notOk(a, data, st)

const combinatorsOk = (a: AnyKw, data: unknown, st: State): boolean =>
  anyOfOk(a, data, st) && oneOfOk(a, data, st) && allOfOk(a, data, st) && ifOk(a, data, st)

const ANY_CHECKS: readonly Check<AnyKw, unknown>[] = [constOk, enumOk, notOk, anyOfOk, oneOfOk, allOfOk, ifOk]

/** The "any" group of `node`. */
export const anyGroup = (node: SNode, a: AnyKw, data: unknown, st: State): boolean => {
  if (st.collect && st.allErrors) {
    const refs = refsOk(node, a, data, st)
    return allPass(ANY_CHECKS, a, data, st) && refs
  }
  return refsOk(node, a, data, st) && valueOk(a, data, st) && combinatorsOk(a, data, st)
}
