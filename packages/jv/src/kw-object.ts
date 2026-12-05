// The object keyword group, in Ajv's order: maxProperties, minProperties, required, propertyNames,
// additionalProperties, dependencies, properties, patternProperties, dependentRequired, dependentSchemas,
// unevaluatedProperties. Property values are read as Ajv reads them (`data[name]`, inherited members included).

import { itemAt } from "@fast-lint/core"
import { K_FALSE, K_TRUE } from "./constants.ts"
import { markKey, runOps } from "./eval-run.ts"
import { sub } from "./kernel.ts"
import { dependenciesOk, dependentRequiredOk, dependentSchemasOk } from "./kw-dependencies.ts"
import { discriminatorOk } from "./kw-discriminator.ts"
import { unevaluatedPropertiesOk } from "./kw-unevaluated.ts"
import type { ObjKw, SNode, Step } from "./node.ts"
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
  for (const re of k.patterns) if (re.test(key)) return false
  return true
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

/** The indexes of the `properties` names a plain object has, in schema order (`null`: look every name up). */
const presentIndexes = (k: ObjKw, data: Data): readonly number[] | null => {
  const index = k.propIndex
  if (index === null) return null
  const proto: unknown = Object.getPrototypeOf(data)
  if (proto !== Object.prototype && proto !== null) return null
  const present: number[] = []
  for (const key of Object.keys(data)) {
    const i = index.get(key)
    if (i !== undefined) present.push(i)
  }
  return present.sort((a, b) => a - b)
}

const propertiesOk = (k: ObjKw, data: Data, st: State): boolean => {
  if (st.prog !== null) runOps(st.prog.props, st)
  const present = presentIndexes(k, data)
  const count = present?.length ?? k.propKeys.length
  const all = st.collect && st.allErrors
  let valid = true
  for (let n = 0; n < count; n++) {
    if (propertyOk(k, data, st, present === null ? n : itemAt(present, n))) continue
    if (!all) return false
    valid = false
  }
  return valid
}

/** The `properties` schema at index `i`, for a defined value. */
const propertyOk = (k: ObjKw, data: Data, st: State, i: number): boolean => {
  const schema = itemAt(k.propNodes, i)
  if (schema.kind === K_TRUE) return true
  const value = member(data, itemAt(k.propKeys, i))
  return value === undefined || sub(schema, value, st, itemAt(k.propSteps, i))
}

/** Ajv marks the keys a pattern matches as evaluated (replayed, eval-props.ts), also for always-valid patterns. */
const markPattern = (k: ObjKw, data: Data, st: State, i: number): boolean => {
  const slot = st.prog?.patternSlot
  if (slot === null || slot === undefined) return true
  const re = itemAt(k.patterns, i)
  for (const key in data) if (re.test(key)) markKey(st, slot, key)
  return true
}

/** One pattern of `patternProperties`; from 2019-09 Ajv keeps validating the other keys after a failure. */
const patternOk = (k: ObjKw, data: Data, st: State, i: number): boolean => {
  const schema = itemAt(k.patternNodes, i)
  if (schema.kind === K_TRUE) return markPattern(k, data, st, i)
  const re = itemAt(k.patterns, i)
  const step = itemAt(k.patternSteps, i)
  const keepGoing = st.collect && (st.allErrors || k.patternsNoBreak)
  let valid = true
  for (const key in data) {
    if (!re.test(key) || patternKeyOk(schema, data, st, [step, key])) continue
    if (!keepGoing || st.returned) return false
    valid = false
  }
  return valid
}

/** One key matching a pattern: validated, then marked as evaluated where Ajv marks it (replay). */
const patternKeyOk = (schema: SNode, data: Data, st: State, [step, key]: readonly [Step, string]): boolean => {
  step.key = key
  const ok = sub(schema, member(data, key), st, step)
  const slot = st.prog?.patternSlot ?? null
  if (slot !== null) markKey(st, slot, key)
  return ok
}

const patternPropertiesOk = (k: ObjKw, data: Data, st: State): boolean => {
  if (st.prog !== null) runOps(st.prog.pattern, st)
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
  unevaluatedPropertiesOk(node, k, data, st) &&
  discriminatorOk(k, data, st)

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
    const evaluated = unevaluatedPropertiesOk(node, k, data, st)
    return discriminatorOk(k, data, st) && evaluated && valid
  }
  return firstHalfOk(k, data, st) && secondHalfOk(node, k, data, st)
}
