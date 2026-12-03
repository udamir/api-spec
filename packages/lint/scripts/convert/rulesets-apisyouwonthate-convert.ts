// Converts the APIs You Won't Hate style guide tests (apisyouwonthate/style-guide __tests__, `testRule`
// scenarios) into fast-lint fixtures with the Spectral 6.17.1 results (design 10 §10.4).
//
// Usage: node scripts/convert/rulesets-apisyouwonthate-convert.ts
// Reads $FAST_LINT_TEST_CORPUS/apisyouwonthate-style-guide, writes packages/fast-lint/test/fixtures/rulesets-apisyouwonthate.

import { join } from "node:path"

import { CORPUS, FIXTURES, sourceOf } from "./rulesets-shared-oracle.ts"
import { convertTestRuleSuite } from "./rulesets-shared-testrule.ts"

await convertTestRuleSuite({
  source: sourceOf("apisyouwonthate-style-guide"),
  root: join(CORPUS, "apisyouwonthate-style-guide"),
  ruleset: "src/ruleset.ts",
  tests: "__tests__",
  helper: "__tests__/__helpers__/helper",
  out: join(FIXTURES, "rulesets-apisyouwonthate"),
  command: "node scripts/convert/rulesets-apisyouwonthate-convert.ts",
})
