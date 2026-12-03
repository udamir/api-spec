// The object keyword group, in Ajv's order: maxProperties, minProperties, required, propertyNames,
// additionalProperties, dependencies, properties, patternProperties, dependentRequired, dependentSchemas,
// unevaluatedProperties. Property values are read as Ajv reads them (`data[name]`, inherited members included).

import { itemAt } from "@fast-lint/core"
import { K_FALSE, K_TRUE } from "./constants.ts"
import { sub } from "./kernel.ts"
import { dependenciesOk, dependentRequiredOk, dependentSchemasOk } from "./kw-dependencies.ts"
import { unevaluatedPropertiesOk } from "./kw-unevaluated.ts"
import type { ObjKw, SNode } from "./node.ts"
import { requiredFor } from "./relax.ts"
import { allPass, append, fail, type Check, type State } from "./state.ts"
import { ADDITIONAL_PROPERTIES_STEP, PROPERTY_NAMES_STEP } from "./steps.ts"

type Data = Readonly<Record<string, unknown>>

/** `data[name]` as Ajv's generated code reads it. */
export const member = (data: Data, name: string): unknown => Reflect.get(data, name)

const countKeys = (data: Data): number => Object.keys(data).length

const maxPropertiesOk = (k: ObjKw, data: Data, st: State): boolean => {
  const max = k.maxProps
  if (max === undefined || countKeys(data) <= max) return true
  if (st.collect) fail(st, "maxProperties", { limit: max }, `must NOT have more than ${max} properties`)
  return false
}

const minPropertiesOk = (k: ObjKw, data: Data, st: State): boolean => {
  const min = k.minProps
  if (min === undefined || countKeys(data) >= min) return true
  if (st.collect) fail(st, "minProperties", { limit: min }, `must NOT have fewer than ${min} properties`)
  return false
}

const requiredOk = (k: ObjKw, data: Data, st: State): boolean => {
  if (k.required === null) return true
  const required = requiredFor(k, k.required, st)
  let valid = true
  for (const name of required) {
    if (member(data, name) !== undefined) continue
    if (!st.collect) return false
    fail(st, "required", { missingProperty: name }, `must have required property '${name}'`)
    if (!st.allErrors) return false
    valid = false
  }
  return valid
}

const propertyNamesOk = (k: ObjKw, data: Data, st: State): boolean => {
  const schema = k.propertyNames
  if (schema === null || schema.kind === K_TRUE) return true
  let valid = true
  for (const key in data) {
    st.composite++
    const outer = st.propertyName
    st.propertyName = key
    const keyValid = sub(schema, key, st, PROPERTY_NAMES_STEP)
    st.propertyName = outer
    st.composite--
    if (keyValid) continue
    if (!st.collect) return false
    append(st, "propertyNames", { propertyName: key }, "property name must be valid")
    if (!st.allErrors) return false
    valid = false
  }
  return valid
}

/** Ajv's `isAdditional`: not a `properties` name (own-member test above 8 names) and no pattern matches. */
const isAdditional = (k: ObjKw, key: string): boolean => {
  const names = k.propKeys
  if (names.length > 8) {
    if (k.propsRaw !== null && Object.prototype.hasOwnProperty.call(k.propsRaw, key)) return false
  } else if (names.includes(key)) return false
  return !k.patterns.some((re) => re.test(key))
}

const additionalPropertyOk = (schema: SNode, data: Data, key: string, st: State): boolean => {
  if (schema.kind !== K_FALSE) {
    ADDITIONAL_PROPERTIES_STEP.key = key
    return sub(schema, member(data, key), st, ADDITIONAL_PROPERTIES_STEP)
  }
  if (st.collect) fail(st, "additionalProperties", { additionalProperty: key }, "must NOT have additional properties")
  return false
}

const additionalPropertiesOk = (k: ObjKw, data: Data, st: State): boolean => {
  const schema = k.addProps
  if (schema === null || schema.kind === K_TRUE) return true
  const all = st.collect && st.allErrors
  let valid = true
  for (const key in data) {
    if (!isAdditional(k, key) || additionalPropertyOk(schema, data, key, st)) continue
    if (!all) return false
    valid = false
  }
  return valid
}

const propertiesOk = (k: ObjKw, data: Data, st: State): boolean => {
  const names = k.propKeys
  const all = st.collect && st.allErrors
  let valid = true
  for (let i = 0; i < names.length; i++) {
    const schema = itemAt(k.propNodes, i)
    if (schema.kind === K_TRUE) continue
    const value = member(data, itemAt(names, i))
    if (value === undefined || sub(schema, value, st, itemAt(k.propSteps, i))) continue
    if (!all) return false
    valid = false
  }
  return valid
}

/** One pattern of `patternProperties`; from 2019-09 Ajv keeps validating the other keys after a failure. */
const patternOk = (k: ObjKw, data: Data, st: State, i: number): boolean => {
  const schema = itemAt(k.patternNodes, i)
  if (schema.kind === K_TRUE) return true
  const re = itemAt(k.patterns, i)
  const step = itemAt(k.patternSteps, i)
  const keepGoing = st.collect && (st.allErrors || k.patternsNoBreak)
  let valid = true
  for (const key in data) {
    if (!re.test(key)) continue
    step.key = key
    if (sub(schema, member(data, key), st, step)) continue
    if (!keepGoing || st.returned) return false
    valid = false
  }
  return valid
}

const patternPropertiesOk = (k: ObjKw, data: Data, st: State): boolean => {
  const patterns = k.patterns
  const all = st.collect && st.allErrors
  let valid = true
  for (let i = 0; i < patterns.length; i++) {
    if (patternOk(k, data, st, i)) continue
    if (!all) return false
    valid = false
  }
  return valid
}

const firstHalfOk = (k: ObjKw, data: Data, st: State): boolean =>
  maxPropertiesOk(k, data, st) &&
  minPropertiesOk(k, data, st) &&
  requiredOk(k, data, st) &&
  propertyNamesOk(k, data, st) &&
  additionalPropertiesOk(k, data, st)

const secondHalfOk = (node: SNode, k: ObjKw, data: Data, st: State): boolean =>
  dependenciesOk(k, data, st) &&
  propertiesOk(k, data, st) &&
  patternPropertiesOk(k, data, st) &&
  dependentRequiredOk(k, data, st) &&
  dependentSchemasOk(k, data, st) &&
  unevaluatedPropertiesOk(node, k, data, st)

const OBJECT_CHECKS: readonly Check<ObjKw, Data>[] = [
  maxPropertiesOk,
  minPropertiesOk,
  requiredOk,
  propertyNamesOk,
  additionalPropertiesOk,
  dependenciesOk,
  propertiesOk,
  patternPropertiesOk,
  dependentRequiredOk,
  dependentSchemasOk,
]

/** The object group of `node` for an object value. */
export const objectGroup = (node: SNode, k: ObjKw, data: Data, st: State): boolean => {
  if (st.collect && st.allErrors) {
    const valid = allPass(OBJECT_CHECKS, k, data, st)
    return unevaluatedPropertiesOk(node, k, data, st) && valid
  }
  return firstHalfOk(k, data, st) && secondHalfOk(node, k, data, st)
}
