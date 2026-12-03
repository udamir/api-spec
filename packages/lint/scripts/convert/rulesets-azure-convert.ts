// Converts the Azure Spectral ruleset tests (Azure/azure-openapi-validator packages/rulesets/src/spectral/test,
// Jest bodies) into fast-lint fixtures with the Spectral 6.17.1 results (design 10 §10.4). The tests' own harness
// (test/utils.ts `linterForRule`: the az-arm, az-common and az-dataplane rulesets with every other rule deleted,
// the tested rule at severity error) runs as it is; `Spectral.prototype.run` is wrapped to record each run.
// Each run is also linted with the declarative equivalent stored in the fixture (the three rulesets extended
// "off", the rule at "error"), and a difference is flagged. The native (non-Spectral) rules and the regression
// tests over azure-rest-api-specs are not converted.
//
// Usage: node scripts/convert/rulesets-azure-convert.ts
// Reads $FAST_LINT_TEST_CORPUS/azure-openapi-validator, writes packages/fast-lint/test/fixtures/rulesets-azure.

import { join } from "node:path"
import { pathToFileURL } from "node:url"

import { DocumentStore } from "./rulesets-shared-docs.ts"
import { commonJsInterop, installHooks, lintState, missingPackage, registerShim } from "./rulesets-shared-hooks.ts"
import { recordRun } from "./rulesets-shared-jest.ts"
import { convertJestSuite } from "./rulesets-shared-jestsuite.ts"
import {
  CORPUS,
  FIXTURES,
  core,
  errorText,
  normalizeResults,
  prepareDocument,
  sourceOf,
} from "./rulesets-shared-oracle.ts"
import type { SpectralLike, SpectralResult } from "./rulesets-shared-oracle.ts"

const ROOT = join(CORPUS, "azure-openapi-validator/packages/rulesets")
const SPECTRAL_DIR = join(ROOT, "src/spectral")
const RULESETS = ["az-arm", "az-common", "az-dataplane"]
/** Rule properties that are not Spectral's; spectral/utils.ts deletes them before Spectral sees the rulesets. */
const EXTRA_PROPERTIES = [
  "stagingOnly",
  "rpcGuidelineCode",
  "disableForTypeSpecDataPlane",
  "disableForTypeSpecDataPlaneReason",
]

type Payload = { rules: Record<string, Record<string, unknown>>; extends?: Payload[] }

const strip = (payload: Payload): Payload => ({
  ...payload,
  rules: Object.fromEntries(
    Object.entries(payload.rules).map(([name, rule]) => [
      name,
      Object.fromEntries(Object.entries(rule).filter(([key]) => !EXTRA_PROPERTIES.includes(key))),
    ]),
  ),
  ...(payload.extends === undefined ? {} : { extends: payload.extends.map(strip) }),
})

installHooks({
  shims: {
    lodash: commonJsInterop("lodash"),
    // A spec polyfill of String.prototype.matchAll (not installed): the built-in behaves the same.
    "string.prototype.matchall": {
      format: "commonjs",
      value: (text: string, regexp: RegExp) => String.prototype.matchAll.call(text, regexp),
    },
    ...Object.fromEntries(
      ["@microsoft.azure/openapi-validator-core", "@apidevtools/json-schema-ref-parser"].map((name) => [
        name,
        missingPackage(name),
      ]),
    ),
  },
})

const load = async (file: string, query = ""): Promise<Record<string, unknown>> =>
  (await import(pathToFileURL(file).href + query)) as Record<string, unknown>

const payloads = await Promise.all(
  RULESETS.map(async (name) => (await load(join(SPECTRAL_DIR, `${name}.ts`)))["default"]),
)
registerShim(join(ROOT, "src/index"), {
  format: "module",
  value: {
    spectralRulesets: { azARM: payloads[0], azCommon: payloads[1], azDataplane: payloads[2] },
    deleteRulesPropertiesInPayloadNotValidForSpectralRules: (await load(join(SPECTRAL_DIR, "utils.ts")))[
      "deleteRulesPropertiesInPayloadNotValidForSpectralRules"
    ],
  },
})

interface Harness {
  readonly rule: string
  readonly noopResolver: boolean
}

const store = new DocumentStore({})
const harnesses = new WeakMap<object, Harness>()
const realUtils = await load(join(SPECTRAL_DIR, "test/utils.ts"), "?real")
const linterForRule = realUtils["default"] as (rule: string, noop?: boolean) => SpectralLike
registerShim(join(SPECTRAL_DIR, "test/utils"), {
  format: "module",
  value: {
    ...realUtils,
    default: (rule: string, noopResolver = false): SpectralLike => {
      const linter = linterForRule(rule, noopResolver)
      harnesses.set(linter, { rule, noopResolver })
      return linter
    },
  },
})

const declarativeRuleset = (rule: string): Record<string, unknown> => ({
  extends: RULESETS.map((name) => [
    { corpus: `azure-openapi-validator/packages/rulesets/src/spectral/${name}.ts` },
    "off",
  ]),
  rules: { [rule]: "error" },
})

type Run = (this: SpectralLike, target: unknown) => Promise<SpectralResult[]>
const { Spectral } = core()
const prototype = Spectral.prototype as unknown as { run: Run }
const originalRun = prototype.run

/** The same document linted with the declarative ruleset of the fixture. */
const declarativeResults = async (harness: Harness, resolver: unknown, text: string): Promise<string> => {
  const spectral = new Spectral(harness.noopResolver ? { resolver } : {})
  spectral.setRuleset({
    extends: payloads.map((payload) => [strip(payload as Payload), "off"]),
    rules: { [harness.rule]: "error" },
  })
  return JSON.stringify(normalizeResults(await originalRun.call(spectral, prepareDocument(text).document), ROOT))
}

const lintAndRecord = async (linter: SpectralLike, harness: Harness, target: unknown): Promise<SpectralResult[]> => {
  const prepared = prepareDocument(target)
  const run = {
    ruleset: declarativeRuleset(harness.rule),
    rulesetPreprocess: { deleteRuleProperties: EXTRA_PROPERTIES },
    ...(harness.noopResolver ? { resolver: "none" } : {}),
    documents: { [prepared.entry]: store.encode(prepared.text) },
    entry: prepared.entry,
    anonymous: true,
  }
  lintState.active = true
  lintState.touched.clear()
  try {
    const results = normalizeResults(await originalRun.call(linter, prepared.document), ROOT)
    const resolver = Reflect.get(linter, "_resolver") as unknown
    const same = (await declarativeResults(harness, resolver, prepared.text)) === JSON.stringify(results)
    return recordRun(
      { ...run, ...(same ? {} : { declarativeRulesetDiffers: true }), spectral: { results } },
      results,
    ) as SpectralResult[]
  } catch (error) {
    recordRun({ ...run, spectral: { error: errorText(error, ROOT) } }, [])
    throw error
  } finally {
    lintState.active = false
  }
}

prototype.run = async function (this: SpectralLike, target: unknown): Promise<SpectralResult[]> {
  const harness = harnesses.get(this)
  return harness === undefined ? originalRun.call(this, target) : lintAndRecord(this, harness, target)
}

await convertJestSuite({
  source: sourceOf("azure-openapi-validator"),
  root: ROOT,
  tests: ["src/spectral/test"],
  pattern: /\.test\.ts$/,
  out: join(FIXTURES, "rulesets-azure"),
  note: 'Converted from the Jest tests of the Azure Spectral rulesets (Azure/azure-openapi-validator packages/rulesets/src/spectral/test) by `node scripts/convert/rulesets-azure-convert.ts`. The rulesets are referenced in the corpus clone, not vendored. A document stored as `{ "json": value }` is the text `JSON.stringify(value, null, 2)`.',
})
