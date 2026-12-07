// Every native rule's options are declared (`defaults`: names, native defaults, types), validated (an undeclared
// option natively, a value of the wrong type under every profile) and read only when declared.

import { AspecLintError } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { nativeRules } from "../../../src/rules/native/index.ts"
import type { NativeRuleImplementation, NativeRuleRequest } from "../../../src/rules/native/types.ts"

const entries = Object.entries(nativeRules).flatMap(([id, implementations]) =>
  implementations.map((implementation, i): [string, NativeRuleImplementation] => [
    `${id}#${String(i)}`,
    implementation,
  ]),
)

const request = (profile: NativeRuleRequest["profile"], options: Record<string, unknown>): NativeRuleRequest => ({
  profile,
  options,
  facets: [null],
  alias: null,
})

const rejects = (run: () => unknown): boolean => {
  try {
    run()
    return false
  } catch (error) {
    return error instanceof AspecLintError && error.code === "ruleset-invalid"
  }
}

/** Options that record which names a rule reads while it is built. */
const recorder = (seen: Set<string>): Record<string, unknown> =>
  new Proxy(
    {},
    {
      get: (_target, key) => {
        if (typeof key === "string") seen.add(key)
        return undefined
      },
      has: (_target, key) => {
        if (typeof key === "string") seen.add(key)
        return false
      },
      getOwnPropertyDescriptor: (_target, key) => {
        if (typeof key === "string") seen.add(key)
        return undefined
      },
    },
  )

describe("native rule options", () => {
  it.each(entries)("%s: declared, validated, read only when declared", (_, implementation) => {
    const declared = new Set(Object.keys(implementation.defaults))
    for (const pins of Object.values(implementation.pins))
      for (const name of Object.keys(pins)) expect(declared).toContain(name)
    for (const profile of implementation.profiles) {
      expect(() => implementation.create(request(profile, { ...implementation.defaults }))).not.toThrow()
      for (const [name, value] of Object.entries(implementation.defaults))
        if (value !== null)
          expect(rejects(() => implementation.create(request(profile, { [name]: Symbol("x") })))).toBe(true)
      const seen = new Set<string>()
      try {
        implementation.create(request(profile, recorder(seen)))
      } catch {
        // a rule whose required option is missing (`allowedValues`) still read it
      }
      for (const name of seen) if (name !== "then" && name !== "toJSON") expect(declared).toContain(name)
    }
    expect(rejects(() => implementation.create(request("native", { "not-an-option": true })))).toBe(true)
  })

  it("ignores undeclared options under a vendor's profile, as the vendor's configuration may carry them", () => {
    const [plural] = nativeRules["path-segment-plural"] ?? []
    expect(() => plural?.create(request("redocly", { severity: "error", unknown: 1 }))).not.toThrow()
    expect(() => plural?.create(request("redocly", { exceptions: "users" }))).toThrow('"exceptions" must be an array')
  })
})
