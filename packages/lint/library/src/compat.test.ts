import { COMPAT_MODES as CATALOG_MODES } from "@fast-lint/rulesets"
import { describe, expect, it } from "vite-plus/test"
import { checkCompat, COMPAT_MODES, isCompatMode } from "./compat.ts"
import { createLinter } from "./lint.ts"

describe("compat", () => {
  it("lists the catalog's compat modes", () => {
    expect(COMPAT_MODES).toEqual(CATALOG_MODES)
    expect(isCompatMode("redocly")).toBe(true)
    expect(isCompatMode("buf")).toBe(false)
  })

  it("rejects an unknown mode", () => {
    expect(() => checkCompat(undefined)).not.toThrow()
    expect(() => checkCompat("native")).not.toThrow()
    expect(() => createLinter({ compat: "redocly" })).not.toThrow()
    // @ts-expect-error -- a JavaScript caller can pass anything
    expect(() => createLinter({ compat: "eslint" })).toThrow(
      'Unknown compat mode "eslint" (auto, spectral, redocly, vacuum, native)',
    )
  })
})
