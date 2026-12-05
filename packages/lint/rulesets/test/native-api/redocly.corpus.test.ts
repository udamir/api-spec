// Corpus differential of the C4b rules against Redocly CLI 2.87.0 (outside the workspace: `FAST_LINT_REDOCLY`, default
// the fast-lint-bench copy; skipped without it or without the corpus). Redocly lints the documents with every C4b
// rule written as its Redocly id (two option sets); fast-lint compiles the same settings through the catalog under the
// Redocly profile. Problems are compared by rule, file, pointer, key flag and message; every difference must belong
// to a listed class. A sample by default; FAST_LINT_FULL=1 lints the reference corpus and the test-case set
// (Redocly's e2e lint fixtures, vacuum's test files).

import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { CORPUS, FULL } from "../corpus.ts"
import { compare, compileRedocly, fastRun, hasRedocly, redoclyRun, type Problem, type RedoclyRules } from "./harness.ts"

const TEST_CORPUS = process.env["FAST_LINT_TEST_CORPUS"] ?? join(CORPUS, "../../../fast-linter-test-corpus")

const SAMPLE = [
  "oas-github_com_api_github_com.json",
  "oas-spotify_com.yaml",
  "oas-googleapis_com_youtube.yaml",
  "oas-amadeus_com_amadeus_flight_most_traveled_destinations.json",
  "aas-v2.6.0-social_media_backend_asyncapi.yaml",
  "multi/oas-twilio_com_api/openapi.yaml",
  "multi/oas-box_com/openapi.json",
].map((name) => join(CORPUS, name))

const entries = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => /(^|\/)openapi\.(ya?ml|json)$/.test(name))
    .map((name) => join(dir, name))

/** Every corpus entry document, and the test-case set's OpenAPI and AsyncAPI documents. */
const allDocuments = (): string[] => [
  ...readdirSync(CORPUS)
    .filter((name) => /\.(ya?ml|json)$/.test(name))
    .map((name) => join(CORPUS, name)),
  ...["oas-box_com", "oas-stripe_com", "oas-twilio_com_api"].map((dir) => join(CORPUS, "multi", dir, "openapi.yaml")),
  ...(existsSync(TEST_CORPUS) ? entries(join(TEST_CORPUS, "redocly-cli/tests/e2e/lint")) : []),
]

const documents = (): string[] => (FULL ? allDocuments() : SAMPLE).filter((file) => existsSync(file))

const ALLOWED = { severity: "error", allowedValues: ["application/json"] }

/** Every C4b rule by its Redocly id, options as Redocly's `all` preset and fixed names for the `names` rules. */
export const RULES_A: RedoclyRules = {
  "operation-operationId": "error",
  "operation-operationId-unique": "error",
  "operation-operationId-url-safe": "error",
  "operation-parameters-unique": "error",
  "operation-2xx-response": "error",
  "operation-4xx-response": "error",
  "operation-4xx-problem-details-rfc7807": "error",
  "response-contains-header": { severity: "error", names: { "2XX": ["x-request-id"], "4xx": ["x-error"] } },
  "response-contains-property": { severity: "error", names: { "2XX": ["id"], "400": ["code"] } },
  "request-mime-type": ALLOWED,
  "response-mime-type": ALLOWED,
  "path-parameters-defined": "error",
  "no-identical-paths": "error",
  "no-ambiguous-paths": "error",
  "path-declaration-must-exist": "error",
  "no-path-trailing-slash": "error",
  "path-not-include-query": "error",
  "no-http-verbs-in-paths": "error",
  "paths-kebab-case": "error",
  "path-segment-plural": "error",
  "path-http-verbs-order": "error",
  "boolean-parameter-prefixes": "error",
  "array-parameter-serialization": "error",
  "spec-no-invalid-parameter-combinations": "error",
  "spec-querystring-parameters": "error",
  "no-unresolved-refs": "error",
  "spec-ref-siblings": "error",
  "spec-strict-refs": "error",
  "no-unused-components": "error",
  "component-name-unique": "error",
  "spec-components-invalid-map-name": "error",
  "spec-no-invalid-xml-combinations": "error",
  "spec-discriminator-defaultMapping": "error",
  "spec-no-invalid-additionalOperations": "error",
  "spec-no-invalid-encoding-combinations": "error",
  "spec-no-invalid-tag-parents": "error",
  "spec-example-values": "error",
}

/** The rules with options, set otherwise. */
export const RULES_B: RedoclyRules = {
  "operation-2xx-response": { severity: "error", validateWebhooks: true, disallowDefault: true },
  "operation-4xx-response": { severity: "error", validateWebhooks: true, excludedMethods: ["get", "Delete"] },
  "response-contains-header": { severity: "error", names: { "200": ["ETag"], "4XX": ["x-error"], default: ["x-req"] } },
  "response-contains-property": { severity: "error", names: { "2xx": ["data"], "201": ["id"] } },
  "request-mime-type": { severity: "error", allowedValues: ["application/json", "multipart/form-data"] },
  "response-mime-type": { severity: "error", allowedValues: ["application/json", "application/xml"] },
  "path-params-defined": "error",
  "no-http-verbs-in-paths": { severity: "error", splitIntoWords: true, excludedPaths: ["/pets/get"] },
  "path-segment-plural": { severity: "error", ignoreLastPathSegment: true, exceptions: ["v1", "v2", "api"] },
  "path-http-verbs-order": { severity: "error", order: ["post", "get", "put", "delete"] },
  "boolean-parameter-prefixes": { severity: "error", prefixes: ["should"] },
  "array-parameter-serialization": { severity: "error", in: ["query"] },
  "component-name-unique": { severity: "error", parameters: "off", requestBodies: "off", strategy: "title" },
}

/** The class of a difference, or undefined when it is unexplained. */
export const classify = (problem: Problem): string | undefined => {
  if (problem.file.startsWith("/https:") || problem.file.startsWith("/http:"))
    return "D-06: Redocly fetched a remote document"
  if (problem.rule === "no-unresolved-refs")
    return "D-06: references outside the root, remote and non-JSON files are refused or reported by the resolver"
  return undefined
}

const line = (sign: string, problem: Problem): string =>
  `${sign} ${problem.rule} ${problem.file}#/${problem.path.join("/")} ${problem.message}`

const differences = async (
  rules: RedoclyRules,
  files = documents(),
): Promise<{ unexplained: string[]; matched: number; redocly: number }> => {
  const outcome = redoclyRun(files, rules, "/")
  const ruleset = await compileRedocly(rules)
  const actual = (
    await Promise.all(files.filter((file) => !outcome.failed.includes(file)).map((file) => fastRun(file, ruleset)))
  ).flat()
  const { missing, extra, matched, redocly } = compare(outcome.problems, actual)
  const explained = [...missing, ...extra].filter((problem) => classify(problem) !== undefined).length
  console.log(
    `C4b Redocly profile: Redocly ${String(redocly)}, matched ${String(matched)}, missing ${String(missing.length)}, extra ${String(extra.length)} (${String(explained)} explained, D-06), ${String(files.length)} documents`,
  )
  const unexplained = [
    ...missing.filter((problem) => classify(problem) === undefined).map((problem) => line("-", problem)),
    ...extra.filter((problem) => classify(problem) === undefined).map((problem) => line("+", problem)),
  ]
  return { unexplained, matched, redocly }
}

describe.skipIf(!hasRedocly || !existsSync(CORPUS))("C4b rules against Redocly CLI 2.87.0 on the corpus", () => {
  it("agree with every C4b rule on, Redocly's options", async () => {
    const { unexplained, matched } = await differences(RULES_A)
    expect(unexplained).toEqual([])
    expect(matched).toBeGreaterThan(0)
  })

  it("agree with the options set otherwise", async () => {
    expect((await differences(RULES_B)).unexplained).toEqual([])
  })

  it("agree on OpenAPI 3.0 `x-webhooks` (Redocly's vendor facet, D-64)", async () => {
    const rules = { ...RULES_A, "operation-2xx-response": { severity: "error", validateWebhooks: true } }
    const { unexplained, matched } = await differences(rules, [
      join(import.meta.dirname, "../fixtures/native-api/x-webhooks.yaml"),
    ])
    expect(unexplained).toEqual([])
    // the path-key rules have Redocly's x-webhooks cells too (path-params, paths-kebab-case, ...)
    expect(matched).toBe(22)
  })
})
