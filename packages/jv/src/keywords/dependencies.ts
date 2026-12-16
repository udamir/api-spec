// `dependencies` (split into property lists, validated first, then schemas), `dependentRequired` and
// `dependentSchemas`.

import type { Op } from "../evaluation/props.ts"
import { runOps } from "../evaluation/run.ts"
import { sub } from "../runtime/kernel.ts"
import { itemAt } from "../core/base.ts"
import type { DependentSchema, ObjKw } from "../compile/node.ts"
import { fail, type State } from "../runtime/state.ts"

type Data = Readonly<Record<string, unknown>>
type PropertyDeps = readonly (readonly [string, readonly string[]])[]

/** The member is present when `data[name] !== undefined`, read through the state's reader. */
const present = (st: State, data: Data, name: string): boolean => st.read(data, name) !== undefined

const missingError = (st: State, keyword: string, prop: string, deps: readonly [string, readonly string[]]): void => {
  const [missing, names] = deps
  const count = names.length
  const list = names.join(", ")
  const params = { property: prop, missingProperty: missing, depsCount: count, deps: list }
  const message = `must have ${count === 1 ? "property" : "properties"} ${list} when property ${prop} is present`
  fail(st, keyword, params, message)
}

/** One property's dependency list; reports the first missing name, or every one with allErrors. */
const propertyDepOk = (keyword: string, data: Data, entry: PropertyDeps[number], st: State): boolean => {
  const [prop, deps] = entry
  if (deps.length === 0 || !present(st, data, prop)) return true
  let valid = true
  for (const dep of deps) {
    if (present(st, data, dep)) continue
    if (!st.collect) return false
    missingError(st, keyword, prop, [dep, deps])
    if (!st.allErrors) return false
    valid = false
  }
  return valid
}

const propertyDepsOk = (keyword: string, list: PropertyDeps | null, data: Data, st: State): boolean => {
  if (list === null) return true
  let valid = true
  for (const entry of list) {
    if (propertyDepOk(keyword, data, entry, st)) continue
    if (!st.collect || !st.allErrors) return false
    valid = false
  }
  return valid
}

/** Schema dependencies; a passing one merges its evaluated properties (`ops`, replayed: eval-props.ts). */
const schemaDepsOk = (
  list: readonly DependentSchema[] | null,
  data: Data,
  st: State,
  ops: readonly (readonly Op[])[] | undefined,
): boolean => {
  if (list === null) return true
  let valid = true
  for (let i = 0; i < list.length; i++) {
    const dep = itemAt(list, i)
    if (!present(st, data, dep.prop)) continue
    if (sub(dep.node, data, st, dep.step)) {
      const merge = ops?.[i]
      if (merge !== undefined) runOps(merge, st)
      continue
    }
    if (!st.collect || !st.allErrors) return false
    valid = false
  }
  return valid
}

export const dependenciesOk = (k: ObjKw, data: Data, st: State): boolean => {
  if (k.depsProp === null && k.depsSchema === null) return true
  if (!st.collect || !st.allErrors)
    return propertyDepsOk("dependencies", k.depsProp, data, st) && schemaDepsOk(k.depsSchema, data, st, st.prog?.deps)
  const a = propertyDepsOk("dependencies", k.depsProp, data, st)
  return schemaDepsOk(k.depsSchema, data, st, st.prog?.deps) && a
}

export const dependentRequiredOk = (k: ObjKw, data: Data, st: State): boolean =>
  propertyDepsOk("dependentRequired", k.depReq, data, st)

export const dependentSchemasOk = (k: ObjKw, data: Data, st: State): boolean =>
  schemaDepsOk(k.depSchemas, data, st, st.prog?.depSchemas)
