import { describe, expect, it, vi } from "vite-plus/test"
import { fallbackErrors, loadFallback } from "./fallback.ts"

vi.mock("ajv-draft-04", () => {
  throw new Error("not installed")
})

describe("loadFallback without ajv-draft-04", () => {
  it("loads the other instances and reports the missing draft-4 one", async () => {
    expect(await loadFallback()).toBe(true)
    const target = { schema: { type: "string" }, instance: "draft4", unicodeRegExp: false, owner: {}, known: [] }
    expect(fallbackErrors(target, 1, true)).toEqual({
      missing: false,
      message: "no Ajv fallback for the draft4 dialect",
    })
  })
})
