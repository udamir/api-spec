// `discriminator` against recorded outcomes of Redocly's Ajv fork (`@redocly/ajv` 8.18.3, a 2020-12 instance with
// `discriminator: true`, `allErrors` on and off): `fixtures/discriminator-fork.json` holds, per case, the document, the
// value, the fork's outcome (compile error, errors or valid; an unresolvable reference as `skip`) and, where jv
// deviates from the fork, jv's own outcome. The fork is not a dependency of this package, so its outcomes are recorded.

import { readFileSync } from "node:fs"
import { describe, expect, it } from "vite-plus/test"
import { DocumentValidator } from "../../src/document/validator.ts"

interface Case {
  readonly label: string
  readonly document: unknown
  readonly value: unknown
  readonly allErrors: boolean
  readonly fork: string
  readonly jv?: string
}

const CASES = JSON.parse(
  readFileSync(new URL("../fixtures/discriminator-fork.json", import.meta.url), "utf8"),
) as Case[]

const OPTIONS = { dialect: "draft2020-12", metaValidation: "off", discriminator: true, cycles: "follow" } as const

/** The outcome in the fixture's notation. */
const outcome = (document: unknown, value: unknown, allErrors: boolean): string => {
  const validator = new DocumentValidator(document, OPTIONS)
  const node = validator.nodeAt("/s")
  if (node === undefined) throw new Error("no schema at /s")
  const result = validator.check(node, value, { allErrors })
  if (result === null) return "valid"
  if (result === "skip") return "skip"
  if (!Array.isArray(result)) return `COMPILE${result.missing ? "(missing)" : ""}: ${result.message}`
  return JSON.stringify(result.map((e) => [e.instancePath, e.schemaPath, e.keyword, e.params, e.message]))
}

describe("discriminator against the recorded fork outcomes", () => {
  it.each(CASES.map((c) => [`${c.label} (allErrors: ${String(c.allErrors)})`, c] as const))("%s", (_, c) => {
    expect(outcome(c.document, c.value, c.allErrors)).toBe(c.jv ?? c.fork)
  })
})
