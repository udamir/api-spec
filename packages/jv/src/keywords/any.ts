// The keyword group without a data type, in evaluation order: `$dynamicAnchor`/`$recursiveAnchor`, `$dynamicRef`/
// `$recursiveRef`, `$ref` (with siblings), const, enum, not, anyOf, oneOf, allOf, if/then/else.

import { itemAt } from "../core/base.ts"
import { K_TRUE, SCOPE_NONE } from "../core/constants.ts"
import { equal } from "../core/equal.ts"
import { runOps } from "../evaluation/run.ts"
import type { Op } from "../evaluation/props.ts"
import { kernel, located, sub } from "../runtime/kernel.ts"
import { dynamicRefsOk, registerAnchors } from "./ref.ts"
import type { AnyKw, SNode, Step } from "../compile/node.ts"
import { append, fail, type State } from "../runtime/state.ts"
import { ELSE_STEP, THEN_STEP } from "../runtime/steps.ts"
import { decide, isQuiet, known, mayDecide, quietFrom, remember } from "../runtime/verdict.ts"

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
  if (a.enumPrimitive) {
    for (const value of values) if (value === data) return true
  } else for (const value of values) if (matches(value, data)) return true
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
    valid = st.programs === null ? kernel.validate(schema, data, st) : located(schema, data, st, "not")
    st.collect = collect
    st.allErrors = allErrors
    st.scope = scope
  }
  if (!valid) return true
  if (st.collect) fail(st, "not", {}, "must NOT be valid")
  return false
}

/** Runs the evaluated-properties operations of a keyword point (eval-props.ts), when they are replayed. */
const replay = (st: State, list: readonly (readonly Op[])[] | undefined, i: number): void => {
  const ops = list?.[i]
  if (ops !== undefined) runOps(ops, st)
}

/** The `anyOf` branches: all of them from 2019-09, else up to the first that passes. */
const anyBranchOk = (a: AnyKw, branches: readonly SNode[], data: unknown, st: State): boolean => {
  let valid = false
  const merges = st.prog?.anyOf
  for (let i = 0; i < branches.length && (a.anyOfAll || !valid); i++) {
    if (!sub(itemAt(branches, i), data, st, itemAt(a.anyOfSteps, i))) continue
    valid = true
    replay(st, merges, i)
  }
  return valid
}

/** The error pass may decide `anyOf`/`oneOf` of `a` by a verdict run (verdict.ts). */
const quietBranches = (a: AnyKw, st: State): boolean => {
  if (!mayDecide(st)) return false
  if (!st.counted) return true
  if (!known(st, a.quiet))
    a.quiet = remember(st, a.quiet, quietFrom(st.source, [...(a.anyOf ?? []), ...(a.oneOf ?? [])], st.refPaths))
  return isQuiet(st, a.quiet)
}

const anyOfOk = (a: AnyKw, data: unknown, st: State): boolean => {
  if (a.anyOf === null || a.anyOfSkip || a.discriminated) return true
  return quietBranches(a, st) ? decide(anyOfRun, a, data, st) : anyOfRun(a, data, st)
}

const anyOfRun = (a: AnyKw, data: unknown, st: State): boolean => {
  const branches = a.anyOf
  /* v8 ignore next -- checked by anyOfOk */
  if (branches === null) return true
  const before = st.errors.length
  st.composite++
  const valid = anyBranchOk(a, branches, data, st)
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
  const prog = st.prog
  let first = -1
  for (let i = 0; i < branches.length; i++) {
    if (!sub(itemAt(branches, i), data, st, itemAt(a.oneOfSteps, i))) continue
    if (first >= 0) return [first, i]
    replay(st, prog?.oneOf, i)
    first = i
  }
  return [first, -1]
}

/** `oneOf` stops at the second passing branch; `passingSchemas` names both. */
const oneOfOk = (a: AnyKw, data: unknown, st: State): boolean => {
  if (a.oneOf === null || a.discriminated) return true
  return quietBranches(a, st) ? decide(oneOfRun, a, data, st) : oneOfRun(a, data, st)
}

const oneOfRun = (a: AnyKw, data: unknown, st: State): boolean => {
  const branches = a.oneOf
  /* v8 ignore next -- checked by oneOfOk */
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
  const prog = st.prog
  let valid = true
  for (let i = 0; i < branches.length; i++) {
    const ok = sub(itemAt(branches, i), data, st, itemAt(a.allOfSteps, i))
    if (!ok && !all) return false
    replay(st, prog?.allOf, i)
    if (!ok) valid = false
  }
  return valid
}

const conditionHolds = (schema: SNode, data: unknown, st: State): boolean => {
  const { collect, allErrors } = st
  st.collect = false
  st.allErrors = false
  st.composite++
  const valid = st.programs === null ? kernel.validate(schema, data, st) : located(schema, data, st, "if")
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
  const prog = st.prog
  const holds = conditionHolds(condition, data, st)
  if (prog !== null) runOps(prog.ifOps, st)
  const schema = holds ? thenS : elseS
  return schema === null || clauseOk(schema, data, st, holds)
}

/** The `then` (condition holds) or `else` clause; a passing clause merges its evaluated properties (replay). */
const clauseOk = (schema: SNode, data: unknown, st: State, holds: boolean): boolean => {
  const prog = st.prog
  const step: Step = holds ? THEN_STEP : ELSE_STEP
  if (sub(schema, data, st, step)) {
    if (prog !== null) runOps(holds ? prog.thenOps : prog.elseOps, st)
    return true
  }
  if (st.collect && !st.returned) append(st, "if", { failingKeyword: step.seg }, `must match "${step.seg}" schema`)
  return false
}

const refsOk = (node: SNode, a: AnyKw, data: unknown, st: State): boolean => {
  if (a.anchors !== null) registerAnchors(a.anchors, node, st)
  if (!dynamicRefsOk(a, data, st)) return false
  if (a.ref === null) return true
  if (st.programs === null) return kernel.validate(a.ref, data, st)
  const prog = st.prog
  const valid = located(a.ref, data, st, "$ref")
  if (prog !== null && (valid || a.ref.inline)) runOps(prog.ref, st)
  return valid
}

const valueOk = (a: AnyKw, data: unknown, st: State): boolean =>
  constOk(a, data, st) && enumOk(a, data, st) && notOk(a, data, st)

const combinatorsOk = (a: AnyKw, data: unknown, st: State): boolean =>
  anyOfOk(a, data, st) && oneOfOk(a, data, st) && allOfOk(a, data, st) && ifOk(a, data, st)

/** allErrors: every keyword of the group runs. */
const allAnyOk = (a: AnyKw, data: unknown, st: State): boolean => {
  const constant = constOk(a, data, st)
  const values = enumOk(a, data, st)
  const not = notOk(a, data, st)
  const any = anyOfOk(a, data, st)
  const one = oneOfOk(a, data, st)
  const all = allOfOk(a, data, st)
  const conditional = ifOk(a, data, st)
  return constant && values && not && any && one && all && conditional
}

/** The "any" group of `node`. */
export const anyGroup = (node: SNode, a: AnyKw, data: unknown, st: State): boolean => {
  if (st.collect && st.allErrors) {
    const refs = !a.refs || refsOk(node, a, data, st)
    return allAnyOk(a, data, st) && refs
  }
  return (!a.refs || refsOk(node, a, data, st)) && valueOk(a, data, st) && combinatorsOk(a, data, st)
}
