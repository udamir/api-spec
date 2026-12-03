// `dependencies` (property lists first, then schemas, as Ajv splits them), `dependentRequired` and
// `dependentSchemas`.

import { sub } from "./kernel.ts"
import type { DependentSchema, ObjKw } from "./node.ts"
import { fail, type State } from "./state.ts"

type Data = Readonly<Record<string, unknown>>
type PropertyDeps = readonly (readonly [string, readonly string[]])[]

const present = (data: Data, name: string): boolean => Reflect.get(data, name) !== undefined

const missingError = (st: State, keyword: string, prop: string, deps: readonly [string, readonly string[]]): void => {
  const [missing, names] = deps
  const count = names.length
  const list = names.join(", ")
  const params = { property: prop, missingProperty: missing, depsCount: count, deps: list }
  const message = `must have ${count === 1 ? "property" : "properties"} ${list} when property ${prop} is present`
  fail(st, keyword, params, message)
}

/** One property's dependency list; Ajv reports the first missing name, or every one with allErrors. */
const propertyDepOk = (keyword: string, data: Data, entry: PropertyDeps[number], st: State): boolean => {
  const [prop, deps] = entry
  if (deps.length === 0 || !present(data, prop)) return true
  let valid = true
  for (const dep of deps) {
    if (present(data, dep)) continue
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

const schemaDepsOk = (list: readonly DependentSchema[] | null, data: Data, st: State): boolean => {
  if (list === null) return true
  let valid = true
  for (const dep of list) {
    if (!present(data, dep.prop) || sub(dep.node, data, st, dep.step)) continue
    if (!st.collect || !st.allErrors) return false
    valid = false
  }
  return valid
}

export const dependenciesOk = (k: ObjKw, data: Data, st: State): boolean => {
  if (!st.collect || !st.allErrors)
    return propertyDepsOk("dependencies", k.depsProp, data, st) && schemaDepsOk(k.depsSchema, data, st)
  const a = propertyDepsOk("dependencies", k.depsProp, data, st)
  return schemaDepsOk(k.depsSchema, data, st) && a
}

export const dependentRequiredOk = (k: ObjKw, data: Data, st: State): boolean =>
  propertyDepsOk("dependentRequired", k.depReq, data, st)

export const dependentSchemasOk = (k: ObjKw, data: Data, st: State): boolean => schemaDepsOk(k.depSchemas, data, st)
