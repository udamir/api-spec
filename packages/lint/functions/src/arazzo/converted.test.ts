// Spectral's Arazzo function tests (converted by scripts/convert/spectral-arazzo-convert.ts into
// test/fixtures/spectral-arazzo): every recorded call through fast-lint's function and Spectral's, with the same
// input, options and formats; the outcomes must be identical, and identical to the outcome recorded at conversion.

import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { compareArazzo } from "../../test/arazzo-oracle.ts"
import { normalize } from "../../test/oracle.ts"

const FIXTURES = join(import.meta.dirname, "../../test/fixtures/spectral-arazzo")

interface FunctionCase {
  readonly id: string
  readonly function: string
  readonly input: unknown
  readonly options: unknown
  readonly formats: readonly string[] | null
  readonly spectral: { readonly results?: unknown; readonly error?: string }
}

const cases: FunctionCase[] = readdirSync(FIXTURES)
  .filter((file) => file.endsWith(".json"))
  .sort()
  .flatMap((file) => JSON.parse(readFileSync(join(FIXTURES, file), "utf8")) as FunctionCase[])

const recorded = (spectral: FunctionCase["spectral"]): string =>
  spectral.error === undefined ? normalize(spectral.results as never) : "throws"

describe("Spectral's Arazzo function tests", () => {
  it("has the 107 converted calls of the 12 test files", () => {
    expect(cases).toHaveLength(107)
    expect(new Set(cases.map((c) => c.function)).size).toBe(12)
  })

  it.each(cases.map((c) => [c.id, c] as const))("%s", async (_id, c) => {
    const { expected, actual } = await compareArazzo(c.function, c.input, c.options, { formats: c.formats })
    expect(actual).toBe(expected)
    expect(actual).toBe(recorded(c.spectral))
  })
})
