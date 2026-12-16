import { describe, expect, it } from "vite-plus/test"
import { fillTemplate } from "../../src/engine/template.ts"

describe("fillTemplate", () => {
  it("replaces each placeholder with a value", () => {
    expect(fillTemplate("Operation {id} is {state}", { id: '"a"', state: 1 })).toBe('Operation "a" is 1')
    expect(fillTemplate("{a} {b} {c}", { a: null, b: { x: [1] }, c: true })).toBe('null {"x":[1]} true')
  })

  it("keeps placeholders without a value and other text in braces", () => {
    expect(fillTemplate("{missing} {undef} {1x} {a-b} ^[a-z]{3}$", { undef: undefined })).toBe(
      "{missing} {undef} {1x} {a-b} ^[a-z]{3}$",
    )
    expect(fillTemplate("{x}", undefined)).toBe("{x}")
    expect(fillTemplate("plain", { x: 1 })).toBe("plain")
  })

  it("never reads a value as a template", () => {
    expect(fillTemplate("{a} {b}", { a: "{b}", b: "B" })).toBe("{b} B")
  })

  it("reads only own values", () => {
    expect(fillTemplate("{toString}", {})).toBe("{toString}")
  })
})
