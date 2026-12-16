// Guard: vendor names appear only in the configuration-mapping areas (`src/vendors/`, `src/convert/mapping/`) and in
// preset or alias literals (`"spectral:oas"`). Every other file of `src` that names a vendor is recorded in
// `vendor-neutral.allow.json` with its count of matching lines; a count may go down, never up, and a lower count asks
// for the entry to shrink. `ASPEC_VENDOR_ALLOW=write` rewrites the allowlist from the tree.

import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import {
  allowlistOf,
  compare,
  namesVendor,
  readAllowlist,
  scan,
  writeAllowlist,
  writeMode,
  type FileMatches,
} from "./support/vendor-neutral.ts"

const ROOT = join(import.meta.dirname, "..")
const ALLOW = join(import.meta.dirname, "vendor-neutral.allow.json")

const SCOPE = { base: ROOT, roots: ["src"], exempt: ["src/vendors/", "src/convert/mapping/"] }

const matches = (path: string, count: number): FileMatches => ({
  path,
  lines: Array.from({ length: count }, (_, index) => ({ line: index + 1, text: "spectral" })),
})

describe("vendor-neutral source", () => {
  it("names vendors only in the mapping areas and the allowlisted files", () => {
    const found = scan(SCOPE)
    if (writeMode()) writeAllowlist(ALLOW, allowlistOf(found))
    expect(compare(found, readAllowlist(ALLOW))).toEqual([])
  })

  it("matches whole words, camelCase parts and package names", () => {
    expect(namesVendor("const redoclyRuleset = 1")).toBe(true)
    expect(namesVendor("SPECTRAL_FORMATS")).toBe(true)
    expect(namesVendor("a buf.yaml file")).toBe(true)
    expect(namesVendor("import x from '@asyncapi/parser'")).toBe(true)
    expect(namesVendor("an ESLint config")).toBe(true)
    expect(namesVendor("better-ajv-errors")).toBe(true)
    expect(namesVendor("const buffer = Buffer.from(text)")).toBe(false)
    expect(namesVendor("spectrally vacuumed")).toBe(false)
  })

  it("allows preset literals and linter directive comments", () => {
    expect(namesVendor('extends: ["spectral:oas", "redocly:all", "graphql-eslint:schema-recommended"]')).toBe(false)
    expect(namesVendor("// eslint-disable-next-line no-console")).toBe(false)
    expect(namesVendor('"spectral:oas" from spectral')).toBe(true)
  })

  it("fails on a vendor word in a file not listed", () => {
    const problems = compare([matches("src/core/new.ts", 1)], {})
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain("src/core/new.ts: names a vendor in 1 lines, not allowlisted")
    expect(problems[0]).toContain("src/core/new.ts:1: spectral")
  })

  it("fails when a listed file has more matching lines than recorded", () => {
    expect(compare([matches("src/a.ts", 3)], { "src/a.ts": 2 })[0]).toContain("allowlist records 2")
  })

  it("asks to lower an entry whose count went down and to remove one that reached zero", () => {
    expect(compare([matches("src/a.ts", 1)], { "src/a.ts": 2 })).toEqual([
      "src/a.ts: names a vendor in 1 lines, allowlist records 2: lower the entry (ASPEC_VENDOR_ALLOW=write)",
    ])
    expect(compare([], { "src/a.ts": 2 })).toEqual([
      "src/a.ts: names no vendor any more: remove its entry (ASPEC_VENDOR_ALLOW=write)",
    ])
    expect(compare([matches("src/a.ts", 2)], { "src/a.ts": 2 })).toEqual([])
  })

  it("keeps the allowlist sorted by path", () => {
    expect(Object.keys(readAllowlist(ALLOW))).toEqual(Object.keys(readAllowlist(ALLOW)).sort())
  })
})
