// Redocly CLI 2.87.0's unit tests of the C4c rules, converted (`convert-redocly-tests.ts`): each case's document is
// linted with its `redocly.yaml` rules compiled from the catalog with the C4c native implementations (Redocly
// profile), and the problems (rule, pointer, message) must equal Redocly CLI's. `security-defined` is composite: only
// its server facet is C4c's (`server-security-defined`), so only problems at servers are compared.

import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import type { Ruleset } from "@fast-lint/core"
import {
  C4C_RULES,
  compiled,
  differences,
  fromResult,
  lintFile,
  tempFile,
  type Problem,
  type RuleSetting,
} from "./support.ts"
import type { RedoclyCase } from "./convert-redocly-tests.ts"

const CASES: readonly RedoclyCase[] = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../fixtures/redocly-c4c/cases.json"), "utf8"),
) as RedoclyCase[]

/** Problems of the composite `security-defined` that other catalog rules implement (operations). */
const otherFacet = (problem: Omit<Problem, "file">): boolean =>
  problem.rule === "security-defined" && !/^#\/(?:components\/)?servers\//.test(problem.pointer)

/** Cases whose difference is explained. */
const KNOWN: Readonly<Record<string, string>> = {
  "no-enum-type-mismatch#16": "Arazzo: the model has no Arazzo kind tree yet (stage C9)",
  "no-required-schema-properties-undefined#51": "Arazzo: the model has no Arazzo kind tree yet (stage C9)",
  "no-schema-type-mismatch#62": "Arazzo: the model has no Arazzo kind tree yet (stage C9)",
  "no-invalid-schema-examples#28":
    "multipleOf: Redocly's Ajv runs with multipleOfPrecision 6; @fast-lint/validator has no such option (requested)",
}

/** The codes the case's rules compile to with a C4c implementation (other rules, e.g. `struct`, are not compared). */
const c4cCodes = (ruleset: Ruleset): Set<string> =>
  new Set(
    Object.values(ruleset.rules)
      .filter((rule) => rule.canonical !== undefined && Object.hasOwn(C4C_RULES, rule.canonical))
      .map((rule) => rule.code ?? rule.name),
  )

const outcome = async (test: RedoclyCase): Promise<{ missing: Problem[]; extra: Problem[] }> => {
  const { ruleset } = await compiled("redocly", test.rules as Record<string, RuleSetting>)
  const codes = c4cCodes(ruleset)
  const compared = (problem: Omit<Problem, "file">): boolean => codes.has(problem.rule) && !otherFacet(problem)
  const file = tempFile("doc.yaml", test.document)
  const actual = (await lintFile(ruleset, file)).map(fromResult).filter(compared)
  const expected = test.expected.filter(compared).map((problem) => ({ ...problem, file }))
  return differences(expected, actual)
}

describe("Redocly's unit tests of the C4c rules", () => {
  it("has the converted cases", () => {
    expect(CASES.length).toBe(182)
  })

  for (const [index, test] of CASES.entries()) {
    const id = `${test.file.replace(/^.*\//, "").replace(".test.ts", "")}#${index}`
    it(`${id}: ${test.name}`, async () => {
      const { missing, extra } = await outcome(test)
      const differs = missing.length > 0 || extra.length > 0
      expect(differs ? (KNOWN[id] ?? { missing, extra }) : "identical").toBe(differs ? KNOWN[id] : "identical")
    })
  }
})
