import { describe, expect, it, vi } from "vite-plus/test"
import { fallbackLoaded, loadFallback } from "./fallback.ts"

vi.mock("ajv-errors", () => {
  throw new Error("not installed")
})

describe("loadFallback without ajv-errors", () => {
  it("resolves to false and leaves the fallback unloaded", async () => {
    expect(await loadFallback()).toBe(false)
    expect(fallbackLoaded()).toBe(false)
  })
})
