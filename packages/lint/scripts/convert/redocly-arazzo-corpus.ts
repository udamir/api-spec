// Records Redocly CLI 2.87.0's problems (the oracle, `REDOCLY_TELEMETRY=off`) on the Arazzo documents of the test
// corpus and on hand-written documents (`packages/rulesets/test/fixtures/native-arazzo/crafted`) with every Arazzo rule
// of Redocly at `error`: its 29 Arazzo and Respect rules, the Arazzo part of `spec-querystring-parameters`, the
// common rules it runs on Arazzo and `struct`. Each document is linted alone in a temporary directory (its source
// descriptions are not loaded, as fast-lint's hosts do not load them yet).
//
//   node scripts/convert/redocly-arazzo-corpus.ts [test corpus]
//   → packages/rulesets/test/fixtures/native-arazzo/redocly-corpus.json

import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"
import { runRedocly } from "./redocly-cli.ts"

const ROOT = resolve(import.meta.dirname, "../..")
const CORPUS = process.argv[2] ?? resolve(ROOT, "../fast-linter-test-corpus")
const FIXTURES = join(ROOT, "packages/rulesets/test/fixtures/native-arazzo")

/** The Arazzo documents of the corpus: the 13 of `arazzo.corpus.test.ts` and the Arazzo 1.1 and other examples. */
export const CORPUS_DOCUMENTS = [
  "arazzo-examples/examples/1.0.0/bnpl-arazzo.yaml",
  "arazzo-examples/examples/1.0.0/ExtendedParametersExample.arazzo.yaml",
  "arazzo-examples/examples/1.0.0/FAPI-PAR.arazzo.yaml",
  "arazzo-examples/examples/1.0.0/LoginAndRetrievePets.arazzo.yaml",
  "arazzo-examples/examples/1.0.0/oauth.arazzo.yaml",
  "arazzo-examples/examples/1.0.0/pet-coupons.arazzo.yaml",
  "openlint-spec/v1/conformance/formats/detect-arazzo/document.yaml",
  "redocly-cli/packages/core/src/__tests__/fixtures/sibling-refs/arazzo.yaml",
  "redocly-cli/tests/e2e/lint/arazzo-malformed-source-descriptions/cafe-workflows.yaml",
  "redocly-cli/tests/e2e/lint/arazzo-not-valid-test-description/museum.yaml",
  "redocly-cli/tests/e2e/lint/arazzo-type-extensions-with-plugin/museum.yaml",
  "redocly-cli/tests/e2e/lint/arazzo-valid-test-description/museum.yaml",
  "vacuum/model/test_files/arazzo/workflow.yaml",
  "redocly-cli/tests/e2e/lint/arazzo-1-1-valid-description/cafe-workflows.yaml",
  "redocly-cli/tests/e2e/lint/spec-step-mutually-exclusive-fields/arazzo.yaml",
  "vacuum/model/test_files/arazzo/flows.yaml",
  "vacuum/model/test_files/arazzo/mixed.yaml",
  "learn-openapis-examples/examples/arazzo/v1.1/tictactoe/arazzo.yaml",
  "learn-openapis-examples/examples/arazzo/v1.1/tictactoe-events/arazzo.yaml",
]

/** Redocly's rule ids on Arazzo documents. */
export const REDOCLY_ARAZZO_RULES = [
  "struct",
  "criteria-unique",
  "no-criteria-xpath",
  "no-duplicated-enum-values",
  "no-enum-type-mismatch",
  "no-mixed-number-range-constraints",
  "no-required-schema-properties-undefined",
  "no-schema-type-mismatch",
  "no-step-requestBody-with-workflowId",
  "no-unsafe-markdown",
  "no-x-security-both-scheme-and-scheme-name",
  "no-x-security-scheme-name-without-openapi",
  "outputs-defined",
  "parameters-unique",
  "requestBody-replacements-unique",
  "sourceDescription-name-unique",
  "sourceDescription-type",
  "sourceDescriptions-not-empty",
  "spec-action-mutually-exclusive-fields",
  "spec-action-stepId-defined",
  "spec-action-workflowId-defined",
  "spec-no-invalid-runtime-expressions",
  "spec-outputs-invalid-map-name",
  "spec-querystring-parameters",
  "spec-sourceDescriptions-defined",
  "spec-step-dependsOn-defined",
  "spec-step-mutually-exclusive-fields",
  "spec-step-operationId-resolved",
  "spec-step-parameters-in-required",
  "spec-step-workflowId-defined",
  "step-onFailure-unique",
  "step-onSuccess-unique",
  "stepId-unique",
  "workflow-dependsOn",
  "workflowId-unique",
  "x-security-scheme-name-reference",
  "x-security-scheme-required-values",
]

const record = (name: string, text: string) => {
  const dir = mkdtempSync(join(tmpdir(), "redocly-arazzo-"))
  writeFileSync(join(dir, basename(name)), text)
  const rules = Object.fromEntries(REDOCLY_ARAZZO_RULES.map((id) => [id, "error"]))
  const problems = runRedocly(dir, [basename(name)], `${JSON.stringify({ extends: [], rules }, null, 2)}\n`)
  return { name, problems: problems.map((problem) => ({ ...problem, source: basename(name) })) }
}

const crafted = readdirSync(join(FIXTURES, "crafted"))
  .filter((name) => name.endsWith(".yaml"))
  .sort()
  .map((name) => record(`crafted/${name}`, readFileSync(join(FIXTURES, "crafted", name), "utf8")))
const corpus = CORPUS_DOCUMENTS.map((path) => record(path, readFileSync(join(CORPUS, path), "utf8")))
writeFileSync(
  join(FIXTURES, "redocly-corpus.json"),
  `${JSON.stringify({ redocly: "2.87.0", corpus, crafted }, null, 1)}\n`,
)
const count = (list: readonly { problems: readonly unknown[] }[]) =>
  list.reduce((sum, item) => sum + item.problems.length, 0)
console.log(
  `${corpus.length} corpus documents (${count(corpus)} problems), ${crafted.length} crafted (${count(crafted)})`,
)
