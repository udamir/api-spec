// Redocly CLI 2.87.0's own unit tests of its Arazzo and Respect rules (`scripts/convert/redocly-arazzo-rule-tests.ts`):
// each case's documents linted with its `redocly.yaml` rules compiled from the catalog under the Redocly profile,
// against Redocly's problems (rule, severity, message, pointer, file, `reportOnKey`).

import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { asProblem, compileWritten, difference, lintDocuments, type Problem, type Written } from "./native-meta.ts"

interface Case {
  readonly file: string
  readonly name: string
  readonly entry: string
  readonly documents: Readonly<Record<string, string>>
  readonly rules: Readonly<Record<string, Written>>
  readonly problems: readonly Problem[]
}

const FIXTURE = join(import.meta.dirname, "fixtures/native-arazzo/redocly-rule-tests.json")
const { cases } = JSON.parse(readFileSync(FIXTURE, "utf8")) as { cases: Case[] }

/** Cases whose difference is explained. */
const SOURCES =
  "the test reads its OpenAPI source descriptions from Redocly's repository folder resources/, which the corpus " +
  "checkout does not hold (the library loads local sources: packages/fast-lint/src/arazzo-sources.test.ts)"
const KNOWN: Readonly<Record<string, string>> = {
  "arazzo/__tests__/spec-step-operationId-resolved.test.ts#60": SOURCES,
  "arazzo/__tests__/spec-step-operationId-resolved.test.ts#61": SOURCES,
}

const writtenRules = (rules: Readonly<Record<string, Written>>): Written =>
  Object.assign({}, ...Object.values(rules)) as Written

describe("Redocly's unit tests of the Arazzo rules", () => {
  it("has the converted cases", () => {
    expect(cases.length).toBe(88)
  })

  it.each(cases.map((item, index) => [`${item.file}#${index}: ${item.name}`, item] as const))(
    "%s",
    async (id, item) => {
      const ruleset = await compileWritten("redocly", writtenRules(item.rules))
      const results = await lintDocuments(item.documents, item.entry, ruleset)
      const { missing, extra } = difference(item.problems, results.map(asProblem))
      const differs = missing.length > 0 || extra.length > 0
      const known = KNOWN[id.slice(0, id.indexOf(":"))]
      // a stale entry (an explained case that is now identical) fails too
      expect(differs ? (known ?? JSON.stringify({ missing, extra }, null, 1)) : "identical").toBe(known ?? "identical")
    },
  )
})
