// Positions whose alternatives differ by the value of their `type` member (the Security Scheme Object: § Security
// Scheme Object `type` selects the scheme and with it the other members). The schema lists every scheme as an
// alternative, so a scheme with one problem fails every alternative, and the errors of all of them arrive together.
// Here the value is validated again against the schemas of the alternatives its `type` selects (definitions of the
// version's schema whose `type` property allows the value), and the errors of the closest one (fewest errors) replace
// the errors at and below the position; a `type` no alternative allows becomes one error naming every allowed value.

import type { ValidationError } from "@api-spec/jv"
import { fromPointer, getPath, isPlainObject, type JsonObject } from "../../../core/index.ts"

const DISCRIMINATOR = "type"

/** Validates a value against a schema: its errors, none when it is valid. */
export type Validate = (schema: unknown, value: unknown) => readonly ValidationError[]

const discriminatorErrors = (errors: readonly ValidationError[], pointer: string): ValidationError[] =>
  errors.filter(
    (error) =>
      error.instancePath === `${pointer}/${DISCRIMINATOR}` && (error.keyword === "enum" || error.keyword === "const"),
  )

/** The positions where at least two alternatives rejected the `type` member, outermost first. */
const unionPositions = (errors: readonly ValidationError[]): string[] => {
  const suffix = `/${DISCRIMINATOR}`
  const pointers = new Set(
    errors.flatMap((error) =>
      error.instancePath.endsWith(suffix) ? [error.instancePath.slice(0, -suffix.length)] : [],
    ),
  )
  return [...pointers]
    .filter((pointer) => discriminatorErrors(errors, pointer).length >= 2)
    .sort((a, b) => a.length - b.length)
}

const allows = (definition: unknown, value: unknown): boolean => {
  const property = getPath(definition, ["properties", DISCRIMINATOR])
  if (!isPlainObject(property)) return false
  const allowed = property["enum"]
  return property["const"] === value || (Array.isArray(allowed) && allowed.includes(value))
}

const within = (pointer: string, instancePath: string): boolean =>
  instancePath === pointer || instancePath.startsWith(`${pointer}/`)

/** The allowed values of every alternative, each once, in the order of the errors. */
const allowedValues = (rejected: readonly ValidationError[]): unknown[] => {
  const values: unknown[] = []
  for (const error of rejected) {
    const list = error.keyword === "enum" ? error.params["allowedValues"] : [error.params["allowedValue"]]
    for (const value of Array.isArray(list) ? list : []) if (!values.includes(value)) values.push(value)
  }
  return values
}

/** The errors at one union position, replaced by those of its closest alternative. */
const resolveAt = (
  errors: readonly ValidationError[],
  pointer: string,
  replacement: { readonly root: unknown; readonly definitions: readonly JsonObject[]; readonly validate: Validate },
): ValidationError[] => {
  const value = getPath(replacement.root, fromPointer(pointer))
  const selected = getPath(value, [DISCRIMINATOR])
  const rejected = discriminatorErrors(errors, pointer)
  const rest = errors.filter((error) => !within(pointer, error.instancePath))
  const candidates = replacement.definitions.filter((definition) => allows(definition, selected))
  if (candidates.length === 0) {
    const params = { allowedValues: allowedValues(rejected) }
    const instancePath = `${pointer}/${DISCRIMINATOR}`
    return [...rest, { instancePath, schemaPath: "#/properties/type/enum", keyword: "enum", params, message: "" }]
  }
  const results = candidates.map((candidate) => replacement.validate(candidate, value))
  const closest = results.reduce((best, list) => (list.length < best.length ? list : best))
  return [...rest, ...closest.map((error) => ({ ...error, instancePath: `${pointer}${error.instancePath}` }))]
}

/** The errors with every union position resolved to its closest alternative. */
export const resolveUnions = (
  errors: readonly ValidationError[],
  root: unknown,
  definitions: readonly JsonObject[],
  validate: Validate,
): ValidationError[] => {
  let resolved = [...errors]
  const done: string[] = []
  for (const pointer of unionPositions(errors)) {
    if (done.some((outer) => within(outer, pointer))) continue
    done.push(pointer)
    resolved = resolveAt(resolved, pointer, { root, definitions, validate })
  }
  return resolved
}
