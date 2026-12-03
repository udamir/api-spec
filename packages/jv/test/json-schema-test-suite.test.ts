// Runs the vendored JSON-Schema-Test-Suite fixtures (scripts/convert/validator-json-schema-test-suite.ts): every
// case must give the suite's verdict, or Spectral's (Ajv's) outcome where the fixture records that it differs.

import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { beforeAll, describe, expect, it } from "vite-plus/test"
import { loadFallback, SchemaValidator, type DialectName } from "../src/index.ts"

const DIR = join(import.meta.dirname, "fixtures/json-schema-test-suite")

type Outcome = boolean | { readonly error: string }

interface Fixture {
  readonly id: string
  readonly dialects: readonly DialectName[]
  readonly schema: unknown
  readonly externalSchemas?: Readonly<Record<string, unknown>>
  readonly cases: readonly {
    readonly description: string
    readonly data: unknown
    readonly valid: boolean
    readonly spectral?: Readonly<Record<string, Outcome>>
  }[]
}

const files = [
  ...readdirSync(DIR).filter((f) => f.endsWith(".json")),
  ...readdirSync(join(DIR, "optional")).map((f) => `optional/${f}`),
]
const fixtures = files.flatMap((file) => JSON.parse(readFileSync(join(DIR, file), "utf8")) as Fixture[])

/**
 * Ajv overflows the stack while compiling these schemas (its base-URI resolution of `$id`s inside `$defs`), so
 * Spectral reports "Maximum call stack size exceeded"; fast-lint resolves them and gives the suite's verdict.
 */
const AJV_COMPILE_OVERFLOWS = new Set([
  "json-schema-test-suite/id.json#3",
  "json-schema-test-suite/id.json#4",
  "json-schema-test-suite/id.json#20",
])

const outcomeOf = (fixture: Fixture, dialect: DialectName, data: unknown): Outcome => {
  const validator = new SchemaValidator({ schemas: fixture.externalSchemas ?? {} })
  const result = validator.check(fixture.schema, data, { dialect })
  if (result === null) return true
  if (Array.isArray(result)) return false
  return { error: result === "skip" ? "skip" : result.message }
}

describe("JSON-Schema-Test-Suite", () => {
  beforeAll(async () => {
    expect(await loadFallback()).toBe(true)
  })

  it("gives the suite's verdict, or Spectral's where Ajv differs", () => {
    const stats = new Map<string, { cases: number; suite: number; ajv: number }>()
    const failures: string[] = []
    for (const fixture of fixtures) {
      for (const dialect of fixture.dialects) {
        const row = stats.get(dialect) ?? { cases: 0, suite: 0, ajv: 0 }
        stats.set(dialect, row)
        for (const c of fixture.cases) {
          const overflow = AJV_COMPILE_OVERFLOWS.has(fixture.id)
          const expected = overflow ? c.valid : (c.spectral?.[dialect] ?? c.valid)
          const actual = outcomeOf(fixture, dialect, c.data)
          row.cases++
          if (JSON.stringify(actual) !== JSON.stringify(expected)) {
            failures.push(`${fixture.id} ${dialect} "${c.description}": ${JSON.stringify(actual)}`)
            continue
          }
          if (overflow || c.spectral?.[dialect] === undefined) row.suite++
          else row.ajv++
        }
      }
    }
    console.log(
      [...stats].map(([d, s]) => `${d}: ${s.cases} cases, ${s.suite} as the suite, ${s.ajv} as Ajv`).join("\n"),
    )
    expect(failures).toEqual([])
  })
})
