import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import {
  deprecate,
  resetDeprecations,
  RULE_FIELD_DEPRECATIONS,
  warnDeprecatedFields,
} from "../../src/core/deprecation.ts"
import { defineRule } from "../../src/core/rule.ts"

const OLD = { code: "ASPEC_LINT_DEP0000", message: "`old` is deprecated: use `new`; removed in 2.0." }

describe("deprecate", () => {
  afterEach(() => {
    resetDeprecations()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it("emits one DeprecationWarning per code and subject", () => {
    const emit = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined)
    deprecate(OLD, 'rule "a"')
    deprecate(OLD, 'rule "a"')
    deprecate(OLD, 'rule "b"')
    deprecate(OLD)
    expect(emit.mock.calls).toEqual([
      ['rule "a": `old` is deprecated: use `new`; removed in 2.0.', { type: "DeprecationWarning", code: OLD.code }],
      ['rule "b": `old` is deprecated: use `new`; removed in 2.0.', { type: "DeprecationWarning", code: OLD.code }],
      ["`old` is deprecated: use `new`; removed in 2.0.", { type: "DeprecationWarning", code: OLD.code }],
    ])
  })

  it("prints nothing without Node's process (a browser)", () => {
    vi.stubGlobal("process", undefined)
    expect(() => deprecate(OLD)).not.toThrow()
    vi.stubGlobal("process", {})
    expect(() => deprecate(OLD, "other")).not.toThrow()
  })
})

describe("deprecated rule fields", () => {
  afterEach(() => {
    resetDeprecations()
    vi.restoreAllMocks()
  })

  it("warns once per rule that uses a deprecated field", () => {
    const emit = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined)
    const fields = new Map([["old", OLD]])
    const usesOld = { id: "uses-old", old: true }
    warnDeprecatedFields(usesOld, fields)
    warnDeprecatedFields(usesOld, fields)
    warnDeprecatedFields({ id: "new-only" }, fields)
    expect(emit.mock.calls.map(([message]) => message)).toEqual([
      'rule "uses-old": `old` is deprecated: use `new`; removed in 2.0.',
    ])
  })

  it("has no deprecated field today: defineRule returns the definition as given and warns about nothing", () => {
    const emit = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined)
    const rule = { id: "r", severity: "warn" } as const
    expect(defineRule(rule)).toBe(rule)
    expect(RULE_FIELD_DEPRECATIONS.size).toBe(0)
    expect(emit).not.toHaveBeenCalled()
  })
})
