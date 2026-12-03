// Converts the IBM OpenAPI ruleset tests (IBM/openapi-validator packages/ruleset/test/rules, Jest bodies) into
// fast-lint fixtures with the Spectral 6.17.1 results (design 10 §10.4). The tests' `testRule`/`unitTestRule`
// helpers are replaced by recorders that lint as the helpers do: `new Spectral()`, a ruleset holding only the
// tested rule object, the document object passed to `spectral.run`.
//
// The ruleset runs from the corpus clone. Its npm dependencies are not installed there: the Spectral packages,
// lodash and chalk resolve from the fast-lint workspace, @ibm-cloud/openapi-ruleset-utilities from the clone
// (packages/utilities), loglevel, loglevel-plugin-prefix and minimatch (debug logging only) are replaced by
// no-op stubs, and validator, inflected and jsonschema (used by three rule functions) are missing: those rules
// throw, and their tests are recorded with the error and flagged.
//
// Usage: node scripts/convert/rulesets-ibm-convert.ts
// Reads $FAST_LINT_TEST_CORPUS/ibm-openapi-validator, writes packages/fast-lint/test/fixtures/rulesets-ibm.

import { join } from "node:path"

import { DocumentStore } from "./rulesets-shared-docs.ts"
import { installHooks, lintState, missingPackage } from "./rulesets-shared-hooks.ts"
import type { Shim } from "./rulesets-shared-hooks.ts"
import { recordRun } from "./rulesets-shared-jest.ts"
import { convertJestSuite } from "./rulesets-shared-jestsuite.ts"
import {
  CORPUS,
  FIXTURES,
  core,
  errorText,
  normalizeResults,
  prepareDocument,
  require,
  sourceOf,
} from "./rulesets-shared-oracle.ts"

const REPO = join(CORPUS, "ibm-openapi-validator")
const ROOT = join(REPO, "packages/ruleset")
const OUT = join(FIXTURES, "rulesets-ibm")
const RULES = "ibm-openapi-validator/packages/ruleset/src/rules/index.js"
const MISSING = ["validator", "inflected", "jsonschema"]

const noop = (): undefined => undefined
const loggers = new Map<string, Record<string, unknown>>()
const logger = (name: string): Record<string, unknown> => {
  const existing = loggers.get(name)
  if (existing !== undefined) return existing
  const created: Record<string, unknown> = { setLevel: noop, getLevel: () => 3, trace: noop, debug: noop }
  Object.assign(created, { info: noop, warn: noop, error: noop, log: noop, getLogger: logger, getLoggers: () => ({}) })
  loggers.set(name, created)
  return created
}

const loggingStubs: Record<string, Shim> = {
  loglevel: { format: "commonjs", value: logger("root") },
  "loglevel-plugin-prefix": { format: "commonjs", value: { reg: noop, apply: noop } },
  minimatch: { format: "commonjs", value: { minimatch: () => false } },
}

let store: DocumentStore | undefined
let exportNames: Map<unknown, string> | undefined

const exportsOf = (): Map<unknown, string> =>
  new Map(Object.entries(require(join(CORPUS, RULES)) as Record<string, unknown>).map(([name, value]) => [value, name]))

/** The rule's export name in src/rules (reloaded after `jest.resetModules()`, which some tests call). */
const ruleReference = (rule: unknown): Record<string, unknown> => {
  exportNames ??= exportsOf()
  if (!exportNames.has(rule)) exportNames = exportsOf()
  const name = exportNames.get(rule)
  return name === undefined ? { inline: "a rule object built by the test" } : { corpus: RULES, export: name }
}

interface LintCall {
  readonly ruleName: string
  readonly rule: Record<string, unknown>
  readonly reference: Record<string, unknown>
  readonly apidef: unknown
}

const lintAndRecord = async (call: LintCall): Promise<unknown> => {
  const { Spectral } = core()
  const spectral = new Spectral()
  spectral.setRuleset({ rules: { [call.ruleName]: call.rule } })
  const prepared = prepareDocument(call.apidef)
  store ??= new DocumentStore({
    "root-document": require(join(ROOT, "test/test-utils/root-document.js")),
    "all-schemas-document": require(join(ROOT, "test/test-utils/all-schemas-document.js")),
  })
  const run = {
    ruleset: { rules: { [call.ruleName]: call.reference } },
    documents: { [prepared.entry]: store.encode(prepared.text) },
    entry: prepared.entry,
    anonymous: true,
  }
  lintState.active = true
  lintState.touched.clear()
  try {
    const results = normalizeResults(await spectral.run(prepared.document), ROOT)
    return recordRun({ ...run, spectral: { results, ...incomplete() } }, results)
  } catch (error) {
    recordRun({ ...run, spectral: { error: errorText(error, ROOT), ...incomplete() } }, [])
    throw error
  } finally {
    lintState.active = false
  }
}

/** A run that called a missing package is not what Spectral reports with the ruleset's real dependencies. */
const incomplete = (): Record<string, unknown> =>
  lintState.touched.size === 0
    ? {}
    : { incomplete: `rule called npm packages that are not installed: ${[...lintState.touched].join(", ")}` }

/** test/test-utils/test-rule.js */
const testRule = (ruleName: string, rule: Record<string, unknown>, apidef: unknown): Promise<unknown> =>
  lintAndRecord({ ruleName, rule, reference: ruleReference(rule), apidef })

/** test/test-utils/unit-test-rule.js: the rule applied to the whole input, without `formats`. */
const unitTestRule = (ruleName: string, rule: Record<string, unknown>, input: unknown): Promise<unknown> => {
  const { formats: _formats, ...rest } = rule
  const reference = { ...ruleReference(rule), override: { given: ["$"], formats: null } }
  return lintAndRecord({ ruleName, rule: { ...rest, given: ["$"] }, reference, apidef: input })
}

installHooks({
  aliases: {
    "@ibm-cloud/openapi-ruleset-utilities": join(REPO, "packages/utilities/src/index.js"),
    "@ibm-cloud/openapi-ruleset-utilities/src/collections": join(REPO, "packages/utilities/src/collections/index.js"),
  },
  shims: {
    ...loggingStubs,
    ...Object.fromEntries(MISSING.map((name) => [name, missingPackage(name)])),
    [join(ROOT, "test/test-utils/test-rule")]: { format: "commonjs", value: testRule },
    [join(ROOT, "test/test-utils/unit-test-rule")]: { format: "commonjs", value: unitTestRule },
  },
})

const counts = await convertJestSuite({
  source: sourceOf("ibm-openapi-validator"),
  root: ROOT,
  tests: ["test/rules"],
  pattern: /\.test\.js$/,
  out: OUT,
  note: "Converted from the Jest rule tests of IBM/openapi-validator (packages/ruleset/test/rules) by `node scripts/convert/rulesets-ibm-convert.ts`. The rules are referenced in the corpus clone, not vendored. Documents derived from the tests' root document and all-schemas document are stored as a JSON Patch over `bases/`.",
})
if (counts.fixtures > 0) store?.write(OUT)
