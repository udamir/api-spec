// The object keyword group, in evaluation order: maxProperties, minProperties, required, propertyNames,
// additionalProperties, dependencies, properties, patternProperties, dependentRequired, dependentSchemas,
// unevaluatedProperties. Property values are read with plain access (`data[name]`, inherited members included).

import { itemAt } from "../core/base.ts"
import { K_FALSE, K_TRUE } from "../core/constants.ts"
import { markKey, runOps } from "../evaluation/run.ts"
import { sub } from "../runtime/kernel.ts"
import { dependenciesOk, dependentRequiredOk, dependentSchemasOk } from "./dependencies.ts"
import { discriminatorOk } from "./discriminator.ts"
import { unevaluatedPropertiesOk } from "./unevaluated.ts"
import type { KeyPattern, ObjKw, PropEntry, SNode } from "../compile/node.ts"
import { requiredFor } from "./relax-required.ts"
import { append, fail, type State } from "../runtime/state.ts"
import { ADDITIONAL_PROPERTIES_STEP, PROPERTY_NAMES_STEP } from "../runtime/steps.ts"

type Data = Readonly<Record<string, unknown>>

/** `data[name]` with plain property access (for members found by iterating the data's own keys). */
export const member = (data: Data, name: string): unknown => Reflect.get(data, name)

const hasOwn = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key)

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
    if (st.read(data, name) !== undefined) continue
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

/**
 * True when `key` is a `properties` name as the additional-property test sees it: up to 8 names compared one by one, more
 * as own members of the `properties` object (looked up in the index when there is one).
 */
const isPropertyName = (k: ObjKw, key: string): boolean => {
  const index = k.propIndex
  if (index !== null) return index.has(key) || (k.protoOwn && key === "__proto__")
  if (k.propKeys.length <= 8) return k.propKeys.includes(key)
  return k.propsRaw !== null && hasOwn(k.propsRaw, key)
}

/** An additional property: not a `properties` name and no pattern matches. */
const isAdditional = (k: ObjKw, key: string): boolean => {
  if (isPropertyName(k, key)) return false
  for (const pattern of k.keyPatterns) if (pattern.test(key)) return false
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

/** A `properties` entry for the value of its name (an absent or `undefined` value passes). */
const propertyOk = (entry: PropEntry, data: Data, st: State): boolean => {
  const schema = entry.node
  if (schema.kind === K_TRUE) return true
  const value = st.read(data, entry.name)
  return value === undefined || sub(schema, value, st, entry.step)
}

/** Every `properties` name looked up in the object. */
const namedPropertiesOk = (k: ObjKw, data: Data, st: State): boolean => {
  const all = st.collect && st.allErrors
  let valid = true
  for (const entry of k.entries) {
    if (propertyOk(entry, data, st)) continue
    if (!all) return false
    valid = false
  }
  return valid
}

/** Inserts `i` into the ascending region of `list` that starts at `base`. */
const insertIndex = (list: number[], base: number, i: number): void => {
  let n = list.length
  for (; n > base; n--) {
    const previous = itemAt(list, n - 1)
    if (previous < i) break
    list[n] = previous
  }
  list[n] = i
}

/** The `properties` entries of the indexes `st.present` holds from `base` on, in schema order. */
const presentEntriesOk = (k: ObjKw, data: Data, st: State, base: number): boolean => {
  const present = st.present
  const end = present.length
  const all = st.collect && st.allErrors
  let valid = true
  for (let n = base; n < end; n++) {
    const entry = k.entries[itemAt(present, n)]
    /* v8 ignore next -- every index is an entry's */
    if (entry === undefined || propertyOk(entry, data, st)) continue
    if (!all) return false
    valid = false
  }
  return valid
}

/**
 * The `properties` names a plain object has, found from its own keys (many names, none an `Object.prototype` member:
 * the same names a lookup of every name finds), validated in schema order.
 */
const presentPropertiesOk = (k: ObjKw, index: ReadonlyMap<string, number>, data: Data, st: State): boolean => {
  const present = st.present
  const base = present.length
  for (const key of Object.keys(data)) {
    const i = index.get(key)
    if (i !== undefined) insertIndex(present, base, i)
  }
  const valid = presentEntriesOk(k, data, st, base)
  present.length = base
  return valid
}

const isPlain = (data: Data): boolean => {
  const proto: unknown = Object.getPrototypeOf(data)
  return proto === Object.prototype || proto === null
}

const propertiesOk = (k: ObjKw, data: Data, st: State): boolean => {
  if (st.prog !== null) runOps(st.prog.props, st)
  const index = k.propIndex
  return index !== null && isPlain(data) ? presentPropertiesOk(k, index, data, st) : namedPropertiesOk(k, data, st)
}

/** Marks the keys a pattern matches as evaluated (replayed, eval-props.ts), also for always-valid patterns. */
const markPattern = (pattern: KeyPattern, data: Data, st: State): boolean => {
  const slot = st.prog?.patternSlot
  if (slot === null || slot === undefined) return true
  for (const key in data) if (pattern.test(key)) markKey(st, slot, key)
  return true
}

/** One key matching a pattern (the pattern's step holds the key): validated, then marked as evaluated (replay). */
const patternKeyOk = (pattern: KeyPattern, data: Data, st: State): boolean => {
  const step = pattern.step
  const key = String(step.key)
  const ok = sub(pattern.node, member(data, key), st, step)
  const slot = st.prog?.patternSlot ?? null
  if (slot !== null) markKey(st, slot, key)
  return ok
}

/** One pattern of `patternProperties`; from 2019-09 the other keys are still validated after a failure. */
const patternOk = (k: ObjKw, pattern: KeyPattern, data: Data, st: State): boolean => {
  if (pattern.node.kind === K_TRUE) return markPattern(pattern, data, st)
  const keepGoing = st.collect && (st.allErrors || k.patternsNoBreak)
  let valid = true
  for (const key in data) {
    if (!pattern.test(key)) continue
    pattern.step.key = key
    if (patternKeyOk(pattern, data, st)) continue
    if (!keepGoing || st.returned) return false
    valid = false
  }
  return valid
}

const patternPropertiesOk = (k: ObjKw, data: Data, st: State): boolean => {
  if (st.prog !== null) runOps(st.prog.pattern, st)
  const all = st.collect && st.allErrors
  let valid = true
  for (const pattern of k.keyPatterns) {
    if (patternOk(k, pattern, data, st)) continue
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

/** allErrors: the keywords up to additionalProperties, every one run. */
const firstHalfAll = (k: ObjKw, data: Data, st: State): boolean => {
  const max = maxPropertiesOk(k, data, st)
  const min = minPropertiesOk(k, data, st)
  const required = requiredOk(k, data, st)
  const names = propertyNamesOk(k, data, st)
  const additional = additionalPropertiesOk(k, data, st)
  return max && min && required && names && additional
}

/** allErrors: the keywords after additionalProperties, every one run. */
const secondHalfAll = (node: SNode, k: ObjKw, data: Data, st: State): boolean => {
  const dependencies = dependenciesOk(k, data, st)
  const properties = propertiesOk(k, data, st)
  const patterns = patternPropertiesOk(k, data, st)
  const required = dependentRequiredOk(k, data, st)
  const schemas = dependentSchemasOk(k, data, st)
  const evaluated = unevaluatedPropertiesOk(node, k, data, st)
  return discriminatorOk(k, data, st) && evaluated && dependencies && properties && patterns && required && schemas
}

/** The object group of `node` for an object value. */
export const objectGroup = (node: SNode, k: ObjKw, data: Data, st: State): boolean => {
  if (st.collect && st.allErrors) {
    const first = firstHalfAll(k, data, st)
    return secondHalfAll(node, k, data, st) && first
  }
  return firstHalfOk(k, data, st) && secondHalfOk(node, k, data, st)
}
