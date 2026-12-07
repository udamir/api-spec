// The options of a native rule, for `explain` and the generated rule documentation: each option's native default and
// what its value must be. The native implementations validate their options when they build the IR rule (an invalid
// value throws `"<name>" must be <expected>`), so the expected value is read by building the rule with a value no check
// accepts; an option the implementation does not check is described by its default's type.

import { errorMessage } from "@api-spec/lint-core"
import type { NativeRuleImplementation } from "@api-spec/lint-functions/native"

/** One option of a native rule. */
export interface NativeOption {
  readonly name: string
  /** The native default (`aspec:recommended`, `aspec:all` and a canonical id without options use it). */
  readonly default: unknown
  /** What a value must be (`a boolean`, `an array of strings`, `"root" or "all"`, …). */
  readonly expected: string
}

const PROBE = Symbol("probe")

const typeOf = (value: unknown): string => {
  if (Array.isArray(value)) return value.every((item) => typeof item === "string") ? "an array of strings" : "an array"
  if (value === null) return "null"
  const type = typeof value
  return type === "object" ? "an object" : `a ${type}`
}

/** What the implementation says a value of the option must be; undefined when it does not check the option. */
const expectedOf = (implementation: NativeRuleImplementation, name: string): string | undefined => {
  try {
    implementation.create({ profile: "native", options: { [name]: PROBE }, facets: [null] })
    return undefined
  } catch (error) {
    return /"[^"]+" must be (.+)$/.exec(errorMessage(error))?.[1]
  }
}

/** The options of a rule's native implementations (one per group with checks for it), by name in default order. */
export const optionsOf = (implementations: readonly NativeRuleImplementation[]): NativeOption[] => {
  const options = new Map<string, NativeOption>()
  for (const implementation of implementations)
    for (const [name, value] of Object.entries(implementation.defaults))
      if (!options.has(name))
        options.set(name, { name, default: value, expected: expectedOf(implementation, name) ?? typeOf(value) })
  return [...options.values()]
}

/** The options of the native rule `id` (the native rule ports imported on first use); empty without one. */
export const nativeOptions = async (id: string): Promise<NativeOption[]> => {
  const { nativeRules } = await import("@api-spec/lint-functions/native")
  const implementations = Object.hasOwn(nativeRules, id) ? nativeRules[id] : undefined
  return optionsOf(implementations ?? [])
}
