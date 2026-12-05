// Converts the OWASP API Security ruleset tests (stoplightio/spectral-owasp-ruleset __tests__, `testRule`
// scenarios) into fast-lint fixtures with the Spectral 6.17.1 results (design 10 §10.4).
//
// Usage: node scripts/convert/rulesets-owasp-convert.ts
// Reads $FAST_LINT_TEST_CORPUS/spectral-owasp-ruleset, writes packages/fast-lint/test/fixtures/rulesets-owasp.

import { join } from "node:path"

import { CORPUS, FIXTURES, sourceOf } from "./rulesets-shared-oracle.ts"
import { convertTestRuleSuite } from "./rulesets-shared-testrule.ts"

await convertTestRuleSuite({
  source: sourceOf("spectral-owasp-ruleset"),
  root: join(CORPUS, "spectral-owasp-ruleset"),
  ruleset: "src/ruleset.ts",
  tests: "__tests__",
  helper: "__tests__/__helpers__/helper",
  out: join(FIXTURES, "rulesets-owasp"),
  command: "node scripts/convert/rulesets-owasp-convert.ts",
})
