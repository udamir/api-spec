import type { Rule } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { overrideSeverity } from "../../src/engine/override.ts"

const rule = (name: string, code?: string): Rule => ({
  type: "native",
  name,
  ...(code === undefined ? {} : { code }),
  description: null,
  message: null,
  severity: 1,
  recommended: true,
  formats: null,
  documentationUrl: null,
  on: [],
  needs: "raw",
  options: {},
  families: null,
})

describe("overrideSeverity", () => {
  it("finds a rule by its IR name, else by its result code", () => {
    expect(overrideSeverity({ a: 0 }, rule("a"))).toBe(0)
    expect(overrideSeverity({ "tag-description": -1 }, rule("tag-description#2", "tag-description"))).toBe(-1)
    expect(overrideSeverity({ b: 0 }, rule("a", "c"))).toBeUndefined()
    expect(overrideSeverity({ b: 0 }, rule("a"))).toBeUndefined()
  })
})
