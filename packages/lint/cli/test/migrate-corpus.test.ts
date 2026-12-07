// `aspec lint migrate` parity on the third-party rulesets and vacuum's own rulesets (FAST_LINT_FULL=1 with the corpus,
// FAST_LINT_TEST_CORPUS; about a minute, IBM's most of it): each ruleset (OWASP, APIs You Won't Hate, Baloise, IBM, Azure with every rule on; vacuum's example
// rulesets) lints the documents of its converted test cases with the original configuration and with the migrated
// `aspec-lint.yaml`; the default migration must give identical results, `--native` agreement is reported.

import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"
import type { LoadOptions } from "@api-spec/lint-loader"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { CORPUS, installCorpusHooks } from "../../loader/test/support/corpus-hooks.ts"
import { documentText, FIXTURES, loadBases, loadSuite } from "../../loader/test/support/fixtures.ts"
import {
  agreement,
  agreementLine,
  lintWith,
  migrateIn,
  outcomeDifference,
  removeTree,
  writeTree,
  type Agreement,
} from "./migrate-support.ts"

const available = existsSync(CORPUS) && process.env["FAST_LINT_FULL"] === "1"

interface Config {
  /** The suite whose documents it lints. */
  readonly suite: string
  /** The configuration file's name and text (its `extends` name corpus files by absolute path). */
  readonly name: string
  readonly text: string
  readonly loader?: LoadOptions
  /**
   * Lint once before comparing: IBM's `ibm-no-circular-refs` keeps state across documents in its module (the converted
   * suite resets modules per test file), so its first run differs from every later one of the same ruleset.
   */
  readonly warm?: boolean
}

const corpus = (path: string): string => join(CORPUS, path)

const AZURE = "azure-openapi-validator/packages/rulesets/src/spectral"

const CONFIGS: Readonly<Record<string, Config>> = {
  owasp: {
    suite: "rulesets-owasp",
    name: ".spectral.yaml",
    text: `extends: [[${JSON.stringify(corpus("spectral-owasp-ruleset/src/ruleset.ts"))}, all]]\n`,
  },
  apisyouwonthate: {
    suite: "rulesets-apisyouwonthate",
    name: ".spectral.yaml",
    text: `extends: [[${JSON.stringify(corpus("apisyouwonthate-style-guide/src/ruleset.ts"))}, all]]\n`,
  },
  "baloise zalando": {
    suite: "rulesets-baloise",
    name: ".spectral.yaml",
    text: `extends: [${JSON.stringify(corpus("baloise-spectral-ruleset/zalando.yml"))}]\n`,
  },
  "baloise baloise": {
    suite: "rulesets-baloise",
    name: ".spectral.yaml",
    text: `extends: [${JSON.stringify(corpus("baloise-spectral-ruleset/baloise.yml"))}]\n`,
  },
  ibm: {
    suite: "rulesets-ibm",
    name: ".spectral.yaml",
    text: `extends: [[${JSON.stringify(corpus("ibm-openapi-validator/packages/ruleset/src/ibm-oas.js"))}, all]]\n`,
    warm: true,
  },
  azure: {
    suite: "rulesets-azure",
    name: ".spectral.yaml",
    text: `extends:\n${["az-arm.ts", "az-common.ts", "az-dataplane.ts"].map((file) => `  - [${JSON.stringify(corpus(`${AZURE}/${file}`))}, all]\n`).join("")}`,
    loader: {
      ignoreRuleProperties: [
        "stagingOnly",
        "rpcGuidelineCode",
        "disableForTypeSpecDataPlane",
        "disableForTypeSpecDataPlaneReason",
      ],
    },
  },
}

/** The documents of a suite's cases, each case in its own directory. */
const suiteDocuments = (suite: string): { files: Record<string, string>; documents: string[] } => {
  const directory = join(FIXTURES, suite)
  const bases = loadBases(directory)
  const files: Record<string, string> = {}
  const documents: string[] = []
  for (const [index, fixture] of loadSuite(directory).entries()) {
    for (const [name, stored] of Object.entries(fixture.documents))
      files[`case-${String(index)}${name}`] = documentText(stored, bases)
    documents.push(`case-${String(index)}${fixture.entry}`)
  }
  return { files, documents }
}

/** vacuum's example rulesets (those that extend vacuum's sets) with OpenAPI documents of vacuum's tests. */
const vacuumConfigs = (): [string, string][] => {
  const examples = corpus("vacuum/rulesets/examples")
  return existsSync(examples)
    ? readdirSync(examples)
        .filter((name) => name.endsWith("-ruleset.yaml"))
        .sort()
        .map((name) => [name, join(examples, name)])
    : []
}

const agreements: Agreement[] = []
let exact = 0

interface Run {
  readonly dir: string
  readonly config: string
  readonly documents: readonly string[]
  readonly loader: LoadOptions
  readonly warm?: boolean | undefined
}

const compare = async (id: string, { dir, config, documents, loader, warm }: Run): Promise<string | undefined> => {
  if (warm === true) await lintWith(config, documents, dir, { loader })
  const before = await lintWith(config, documents, dir, { loader })
  const migrated = await migrateIn(dir, { files: [config], loader })
  if ("errors" in migrated) return outcomeDifference(before, migrated, dir)
  const difference = outcomeDifference(before, await lintWith(migrated.file, documents, dir, { loader }), dir)
  if (difference !== undefined && process.env["SHOW"] !== undefined) console.log(`DIFF ${id}: ${difference}`)
  const native = await migrateIn(dir, { files: [config], loader, native: true })
  if (!("errors" in native)) {
    const measured = agreement(before, await lintWith(native.file, documents, dir, { loader }), dir)
    agreements.push(measured)
    if (measured.identical === measured.vendor && measured.vendor === measured.migrated) exact++
    console.log(agreementLine(id, 1, measured.identical === measured.vendor ? 1 : 0, measured))
  }
  return difference
}

describe.skipIf(!available)("aspec lint migrate: third-party and vacuum rulesets", () => {
  installCorpusHooks()
  for (const [id, config] of Object.entries(CONFIGS))
    it(id, async () => {
      const { files, documents } = suiteDocuments(config.suite)
      const dir = writeTree({ ...files, [config.name]: config.text })
      try {
        const file = join(dir, config.name)
        const run = { dir, config: file, documents, loader: config.loader ?? {}, warm: config.warm }
        expect(await compare(id, run)).toBeUndefined()
      } finally {
        removeTree(dir)
      }
    })
  for (const [id, file] of vacuumConfigs())
    it(`vacuum ${id}`, async () => {
      const { files, documents } = suiteDocuments("rulesets-owasp")
      const dir = writeTree(files)
      try {
        expect(await compare(id, { dir, config: file, documents, loader: {} })).toBeUndefined()
      } finally {
        removeTree(dir)
      }
    })
  afterAll(() => {
    const configs = Object.keys(CONFIGS).length + vacuumConfigs().length
    console.log(`third-party and vacuum rulesets: ${String(exact)}/${String(configs)} identical under --native`)
  })
})
