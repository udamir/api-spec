// spectral-rulesets' `getAllFailureActions`, `getAllSuccessActions` and `getAllParameters`: a step's actions or
// parameters combined with its workflow's (step entries replace workflow entries of the same name, and for
// parameters the same `in`), reusable objects (`{ reference }`) resolved against `components`, unresolvable and
// duplicate entries renamed with a `masked-…` prefix that the validation functions read back.

import { isPlainObject } from "../../../core/index.ts"
import { has, list, member, optional, show, text, truthy } from "./js.ts"
import { arazzoRuntimeExpressionValidation } from "./runtime-expression.ts"

/** A combined entry: the object as written or resolved (`name` read through it), or a masked stand-in. */
export type Entry = object

interface Kind {
  /** `name` must be an own string, `in` a string or absent (parameters), or `name` and `type` present (actions). */
  readonly accepts: (value: unknown) => value is object
  /** Two entries are the same one. */
  readonly same: (a: object, b: object) => boolean
  /** A reusable object resolved: the component, or a masked stand-in. */
  readonly resolve: (reference: object, spec: unknown) => unknown
}

const nameOf = (entry: object): unknown => member(entry, "name")

const masked = (name: string, isAction: boolean): object => (isAction ? { name, type: "" } : { name })

/** The entries of one list, reusable objects resolved, duplicates renamed `masked-duplicate-<name>`. */
const resolveAll = (entries: unknown, spec: unknown, kind: Kind): object[] => {
  const target: object[] = []
  for (const entry of list(entries)) {
    const value: unknown = isPlainObject(entry) && has("reference", entry) ? kind.resolve(entry, spec) : entry
    if (!kind.accepts(value)) continue
    const duplicate = target.some((existing) => kind.same(existing, value))
    target.push(duplicate ? { ...value, name: `masked-duplicate-${show(nameOf(value))}` } : value)
  }
  return target
}

const combine = (outer: unknown, inner: unknown, spec: unknown, kind: Kind): object[] => {
  const combined = outer === undefined ? [] : resolveAll(outer, spec, kind)
  const own = inner === undefined ? [] : resolveAll(inner, spec, kind)
  for (const entry of own) {
    const index = combined.findIndex((existing) => kind.same(existing, entry))
    if (index === -1) combined.push(entry)
    else combined[index] = entry
  }
  return combined
}

const isAction = (value: unknown): value is object =>
  typeof value === "object" && value !== null && has("name", value) && has("type", value)

const sameName = (a: object, b: object): boolean => nameOf(a) === nameOf(b)

/** `spec.components?.<kind>?.[name]` with `name` the reference after its `$components.<kind>.` prefix. */
const component = (spec: unknown, kind: string, reference: string): unknown =>
  optional(optional(member(spec, "components"), kind), reference.replace(`$components.${kind}.`, ""))

const failureAction = (reference: object, spec: unknown): unknown => {
  const name = member(reference, "reference")
  const invalid = masked(`masked-invalid-reusable-failure-action-reference-${show(name)}`, true)
  if (!text(name).startsWith("$components.failureActions.")) return invalid
  if (!arazzoRuntimeExpressionValidation(name, spec)) return invalid
  const resolved = component(spec, "failureActions", text(name))
  return truthy(resolved) ? resolved : masked(`masked-unresolved-failure-action-reference-${show(name)}`, true)
}

const successAction = (reference: object, spec: unknown): unknown => {
  const name = member(reference, "reference")
  if (!arazzoRuntimeExpressionValidation(name, spec))
    return masked(`masked-invalid-reusable-success-action-reference-${show(name)}`, true)
  const resolved = component(spec, "successActions", text(name))
  return truthy(resolved) ? resolved : masked(`masked-non-existing-success-action-reference-${show(name)}`, true)
}

const isParameter = (value: unknown): value is object => {
  if (typeof value !== "object" || value === null) return false
  const location = member(value, "in")
  return typeof member(value, "name") === "string" && (typeof location === "string" || location === undefined)
}

const locationOf = (entry: object): unknown => member(entry, "in") ?? ""

const sameParameter = (a: object, b: object): boolean =>
  isParameter(a) && isParameter(b) && nameOf(a) === nameOf(b) && locationOf(a) === locationOf(b)

const parameter = (reference: object, spec: unknown): unknown => {
  const name = member(reference, "reference")
  if (!arazzoRuntimeExpressionValidation(name, spec))
    return masked(`masked-invalid-reusable-parameter-reference-${show(name)}`, false)
  const resolved = component(spec, "parameters", text(name))
  return truthy(resolved) ? resolved : masked(`masked-unresolved-parameter-reference-${show(name)}`, false)
}

const FAILURE: Kind = { accepts: isAction, same: sameName, resolve: failureAction }
const SUCCESS: Kind = { accepts: isAction, same: sameName, resolve: successAction }
const PARAMETER: Kind = { accepts: isParameter, same: sameParameter, resolve: parameter }

/** `if (list) resolve(list)`: JavaScript's truthiness test before the list is read. */
const whenTruthy = (value: unknown): unknown => (truthy(value) ? value : undefined)

/** `if (list != null) resolve(list)`. */
const whenPresent = (value: unknown): unknown => value ?? undefined

/** `getAllFailureActions(step, workflow, arazzoSpec)`. */
export const getAllFailureActions = (step: unknown, workflow: unknown, spec: unknown): Entry[] =>
  combine(whenTruthy(member(workflow, "failureActions")), whenTruthy(member(step, "onFailure")), spec, FAILURE)

/** `getAllSuccessActions(step, workflow, arazzoSpec)`. */
export const getAllSuccessActions = (step: unknown, workflow: unknown, spec: unknown): Entry[] =>
  combine(whenTruthy(member(workflow, "successActions")), whenTruthy(member(step, "onSuccess")), spec, SUCCESS)

/** `getAllParameters(step, workflow, arazzoSpec)`. */
export const getAllParameters = (step: unknown, workflow: unknown, spec: unknown): Entry[] =>
  combine(whenPresent(member(workflow, "parameters")), whenPresent(member(step, "parameters")), spec, PARAMETER)
