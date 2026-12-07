// Every native rule's options are declared and checked in one place (roadmap stage P): an implementation's `defaults`
// declare its options (their names, native defaults and types; `explain` and the generated rule documentation read
// them), and each option given is checked against them when an implementation builds its IR rule. Under the native
// profile an option the rule does not declare is an error; under a vendor's profile (a `redocly.yaml`) it is ignored
// as the vendor's configuration may carry it. A value of another type than the declared default is an error with the
// `"<option>" must be <type>` wording the implementations' own checks use. Implementations check finer constraints
// (enumerations, patterns) themselves.

import { AspecLintError, isPlainObject } from "../../core/index.ts"
import type { NativeRuleImplementation, NativeRuleRequest } from "./types.ts"

/** The type a value of an option must have, after its declared default; undefined when any value goes (`null`). */
const typeOf = (value: unknown): string | undefined => {
  if (value === null || value === undefined) return undefined
  if (Array.isArray(value)) return "an array"
  return isPlainObject(value) ? "an object" : `a ${typeof value}`
}

const invalid = (id: string, message: string): AspecLintError =>
  new AspecLintError("ruleset-invalid", `"${id}" options: ${message}`)

/** Throws `ruleset-invalid` for an option the implementation does not declare (under the native profile). */
export const checkNames = (id: string, implementation: NativeRuleImplementation, request: NativeRuleRequest): void => {
  if (request.profile === "redocly") return
  for (const name of Object.keys(request.options))
    if (!Object.hasOwn(implementation.defaults, name)) throw invalid(id, `"${name}" is not an option of this rule`)
}

/**
 * Throws `ruleset-invalid` for a declared option of another type than its default. Run after the implementation's own
 * checks, whose messages say more (`"scope" must be "root" or "all"`).
 */
export const checkTypes = (id: string, implementation: NativeRuleImplementation, request: NativeRuleRequest): void => {
  const { defaults } = implementation
  for (const [name, value] of Object.entries(request.options)) {
    const expected = Object.hasOwn(defaults, name) ? typeOf(defaults[name]) : undefined
    if (expected !== undefined && typeOf(value) !== expected) throw invalid(id, `"${name}" must be ${expected}`)
  }
}
