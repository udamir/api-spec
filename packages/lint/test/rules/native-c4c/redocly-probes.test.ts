// Redocly CLI 2.87.0 on hand-written probes of its example rules (`record-redocly-probes.ts`, the CLI run as a black
// box): what the `redocly` preset of `@api-spec/jv/examples` reproduces (ajv-errors' `errorMessage` ignored, `u`-flag
// patterns, keywords next to `$ref` applied in OpenAPI 3.0 and 3.1, closed objects next to a `$ref`) must give
// Redocly's problems (rule, pointer, message); the probes of the differences that remain are listed with their cause.

import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { redoclyCaseOutcome } from "./support.ts"
import type { RedoclyCase } from "./convert-redocly-tests.ts"

const CASES: readonly RedoclyCase[] = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../fixtures/redocly-probes/cases.json"), "utf8"),
) as RedoclyCase[]

/** Probes whose difference is explained (open). */
const KNOWN: Readonly<Record<string, string>> = {
  "an extra member rejected by a closed $ref target and by the closed schema next to the $ref":
    "Redocly reports the member once per closed schema; the 2020-12 view reports it once, as Ajv does when the target's `unevaluatedProperties: false` is written",
  "closed $ref targets of anyOf, oneOf and not branches":
    "Redocly closes the `$ref` targets of `anyOf`, `oneOf` and `not` branches; the 2020-12 view points them at open copies",
}

describe("Redocly CLI 2.87.0 on probes of its example rules", () => {
  it("has the recorded probes", () => {
    expect(CASES.length).toBe(6)
  })

  for (const test of CASES) {
    it(test.name, async () => {
      const { missing, extra } = await redoclyCaseOutcome(test)
      const differs = missing.length > 0 || extra.length > 0
      expect(differs ? (KNOWN[test.name] ?? { missing, extra }) : "identical").toBe(
        differs ? KNOWN[test.name] : "identical",
      )
    })
  }

  it("lists only probes that still differ", async () => {
    for (const test of CASES.filter((probe) => Object.hasOwn(KNOWN, probe.name))) {
      const { missing, extra } = await redoclyCaseOutcome(test)
      expect(missing.length + extra.length, test.name).toBeGreaterThan(0)
    }
  })
})
