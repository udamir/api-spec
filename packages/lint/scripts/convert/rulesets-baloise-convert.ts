// Converts the Baloise ruleset tests (baloise-incubator/spectral-ruleset tests/, Jest bodies over a base OpenAPI
// document) into fast-lint fixtures with the Spectral 6.17.1 results (design 10 §10.4). The YAML rulesets
// (zalando.yml, baloise.yml, functions/*.js) load with the Spectral CLI's own loader.
//
// Usage: node scripts/convert/rulesets-baloise-convert.ts
// Reads $FAST_LINT_TEST_CORPUS/baloise-spectral-ruleset, writes packages/fast-lint/test/fixtures/rulesets-baloise.

import { join } from "node:path"

import { DocumentStore } from "./rulesets-shared-docs.ts"
import { installHooks } from "./rulesets-shared-hooks.ts"
import { recordRun } from "./rulesets-shared-jest.ts"
import { convertJestSuite } from "./rulesets-shared-jestsuite.ts"
import {
  CORPUS,
  FIXTURES,
  core,
  normalizeResults,
  prepareDocument,
  readText,
  require,
  sourceOf,
} from "./rulesets-shared-oracle.ts"

const ROOT = join(CORPUS, "baloise-spectral-ruleset")
const OUT = join(FIXTURES, "rulesets-baloise")
const rulesets = new Map<string, unknown>()

interface CliRuleset {
  readonly getRuleset: (file: string) => Promise<unknown>
}

const rulesetFor = async (flavor: string): Promise<unknown> => {
  const loaded = rulesets.get(flavor)
  if (loaded !== undefined) return loaded
  const { getRuleset } = require("@stoplight/spectral-cli/dist/services/linter/utils/getRuleset.js") as CliRuleset
  const ruleset = await getRuleset(join(ROOT, `${flavor}.yml`))
  rulesets.set(flavor, ruleset)
  return ruleset
}

/** tests/helpers/fixtures.ts reads with js-yaml, which is not installed; @stoplight/yaml parses these the same. */
const parseFixture = (path: string): unknown => {
  const { parse } = require("@stoplight/yaml") as { readonly parse: (text: string) => unknown }
  return parse(readText(join(ROOT, "tests/fixtures", path)))
}
const loadOpenApiSpec = (path: string): Promise<unknown> => Promise.resolve(parseFixture(path))
const store = new DocumentStore({ "base-openapi": parseFixture("base-openapi.yml") })

/** tests/helpers/spectral-facade.ts: the flavor's ruleset, the default resolver, `spectral.run(openApi)`. */
const lint = async (openApi: unknown, flavor = "zalando"): Promise<unknown> => {
  const { Spectral } = core()
  const spectral = new Spectral()
  spectral.setRuleset(await rulesetFor(flavor))
  const prepared = prepareDocument(openApi)
  const results = normalizeResults(await spectral.run(prepared.document), ROOT)
  const run = {
    ruleset: { corpus: `baloise-spectral-ruleset/${flavor}.yml` },
    documents: { [prepared.entry]: store.encode(prepared.text) },
    entry: prepared.entry,
    anonymous: true,
    spectral: { results },
  }
  return recordRun(run, results)
}

installHooks({ shims: { [join(ROOT, "tests/helpers")]: { format: "module", value: { lint, loadOpenApiSpec } } } })

const counts = await convertJestSuite({
  source: sourceOf("baloise-spectral-ruleset"),
  root: ROOT,
  tests: ["tests"],
  pattern: /\.test\.ts$/,
  out: OUT,
  note: "Converted from the Jest tests of baloise-incubator/spectral-ruleset by `node scripts/convert/rulesets-baloise-convert.ts`. The rulesets (zalando.yml, baloise.yml, functions/) are referenced in the corpus clone, not vendored. Documents derived from tests/fixtures/base-openapi.yml are stored as a JSON Patch over `bases/base-openapi.json`.",
})
if (counts.fixtures > 0) store.write(OUT)
