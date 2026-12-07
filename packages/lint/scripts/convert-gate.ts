// The converter gate (design chapter 16 §16.8.2, stage T5): `aspec lint convert` on every vendor configuration of the
// parity suites (the configurations `migrate`'s parity suite uses: OpenLint's rulesets, Redocly CLI's e2e and rule unit
// configurations, vacuum's presets and a custom vacuum ruleset; the third-party Spectral rulesets of the corpus; ESLint
// configurations with graphql-eslint), verified on the suites' documents and generated mutations. Each configuration
// must verify identical (or be rejected as the vendor rejects it); rules that do not convert stay on the fallback route,
// and the rules are counted per fidelity level.
//
// Each configuration is converted twice: with Spectral rules written as YAML declarative rules, and as a TypeScript
// module (`--emit ts`: `defineRule` with Spectral's functions hosted), each verified; the fidelity counts are printed
// for both outputs.
//
// Usage: node --conditions=source scripts/convert-gate.ts [suite ...] [--accept] [--show] [--emit yaml|ts]
//   suites: openlint redocly-e2e redocly-unit vacuum third-party graphql (default: all); --emit: one output only

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { convertAndVerify, type ConvertRun } from "../src/convert/index.ts"
import { loadRuleset } from "../src/config/index.ts"
import { CORPUS, installCorpusHooks } from "../test/config/support/corpus-hooks.ts"
import { documentText, loadBases } from "../test/config/support/fixtures.ts"

const ROOT = resolve(import.meta.dirname, "..")
const FIXTURES = join(ROOT, "test/linter/fixtures")
const REDOCLY = join(ROOT, "test/config/fixtures/redocly-parity")
const SHOW = process.argv.includes("--show")
/** `--accept`: write approximate conversions too (each verified, else back on the fallback route). */
const ACCEPT = process.argv.includes("--accept")
/** `--only <text>`: the third-party rulesets whose path holds the text; `--limit <n>`: their first n documents. */
const optionValue = (name: string): string | undefined => {
  const index = process.argv.indexOf(name)
  return index < 0 ? undefined : process.argv[index + 1]
}
const ONLY = optionValue("--only")
const LIMIT = Number(optionValue("--limit") ?? "Infinity")
type Emit = "yaml" | "ts"
const EMITS: readonly Emit[] =
  optionValue("--emit") === undefined ? ["yaml", "ts"] : [optionValue("--emit") === "ts" ? "ts" : "yaml"]
const API = /^(?:openapi|swagger|asyncapi|arazzo)\s*:|^\s*\{?\s*"(?:openapi|swagger|asyncapi|arazzo)"\s*:/m

interface Case {
  readonly files: Readonly<Record<string, string>>
  /** The configuration (relative to the case directory). */
  readonly config: string
  readonly documents: readonly string[]
  /** The vendor rejects the configuration (OpenLint's invalid rulesets). */
  readonly rejected?: boolean
}

interface Tally {
  readonly emit: Emit
  configurations: number
  rejected: number
  identical: number
  mutations: number
  differing: string[]
  failed: string[]
  fidelity: Map<string, number>
  routes: Map<string, number>
  reasons: Map<string, number>
}

const tally = (emit: Emit): Tally => ({
  emit,
  configurations: 0,
  rejected: 0,
  identical: 0,
  mutations: 0,
  differing: [],
  failed: [],
  fidelity: new Map(),
  routes: new Map(),
  reasons: new Map(),
})

const add = (map: Map<string, number>, key: string): void => {
  map.set(key, (map.get(key) ?? 0) + 1)
}

const record = (t: Tally, id: string, run: ConvertRun): void => {
  t.configurations++
  t.mutations += run.verification?.mutations ?? 0
  for (const rule of run.rules) {
    add(t.fidelity, rule.fidelity)
    add(t.routes, rule.route === "tree" ? `tree (${rule.output})` : rule.route)
    if (rule.reason !== undefined) add(t.reasons, rule.reason.replace(/^[$@].*?: /, "").replace(/"[^"]*"/g, '"…"'))
  }
  const differences = run.verification?.differences.length ?? 0
  if (differences === 0) t.identical++
  else {
    t.differing.push(`${id}: ${String(differences)} differences`)
    if (SHOW)
      for (const d of run.verification?.differences.slice(0, 4) ?? [])
        console.log(`  ${id} ${d.side} ${d.mutation ?? ""} ${JSON.stringify(d.result)}`)
  }
}

const writeTree = (files: Readonly<Record<string, string>>): string => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "convert-gate-")))
  for (const [name, text] of Object.entries(files)) {
    const file = join(base, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
  return base
}

const rejects = (file: string): Promise<boolean> =>
  loadRuleset(file).then(
    () => false,
    () => true,
  )

const runCase = async (t: Tally, id: string, item: Case): Promise<void> => {
  const base = writeTree(item.files)
  try {
    const file = join(base, item.config)
    const documents = item.documents.map((name) => join(base, name))
    const run = await convertAndVerify({ file, cwd: base, documents, acceptApproximate: ACCEPT, emit: t.emit })
    if (item.rejected === true) t.failed.push(`${id}: converted a configuration the vendor rejects`)
    else record(t, id, run)
  } catch (error) {
    // a configuration the vendor's loader rejects is rejected alike
    if (item.rejected === true || (await rejects(join(base, item.config)))) t.rejected++
    else t.failed.push(`${id}: ${((error as Error).message.split("\n")[0] ?? "").replaceAll(base, "")}`)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
}

// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the fixtures' shapes
const json = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T

// ------------------------------------------------------------------------------------------------ suites

interface OpenLintFixture {
  readonly id: string
  readonly ruleset: { readonly file?: string }
  readonly documents: Readonly<Record<string, string | { readonly json: unknown }>>
  readonly entry: string
  readonly spectral: { readonly results?: unknown }
}

const openlint = (): [string, Case][] =>
  readdirSync(join(FIXTURES, "openlint"))
    .filter((name) => name.endsWith(".json"))
    .sort()
    .flatMap((name) => json<OpenLintFixture[]>(join(FIXTURES, "openlint", name)))
    .filter((fixture) => fixture.ruleset.file !== undefined)
    .map((fixture): [string, Case] => {
      const files = Object.fromEntries(
        Object.entries(fixture.documents).map(([file, stored]) => [
          file.slice(1),
          typeof stored === "string" ? stored : JSON.stringify(stored.json, null, 2),
        ]),
      )
      const config = String(fixture.ruleset.file).slice(1)
      const rejected = fixture.spectral.results === undefined
      return [fixture.id, { files, config, documents: [fixture.entry.slice(1)], rejected }]
    })

const apiDocuments = (files: Readonly<Record<string, string>>): string[] =>
  Object.keys(files)
    .filter((name) => /\.(?:ya?ml|json)$/.test(name) && !/redocly|lint-ignore/.test(name))
    .filter((name) => API.test((files[name] ?? "").slice(0, 4000)))
    .sort()

interface RedoclyE2e {
  readonly name: string
  readonly files: Readonly<Record<string, string>>
}

const e2e = (): RedoclyE2e[] => json<{ cases: RedoclyE2e[] }>(join(REDOCLY, "e2e.json")).cases

const redoclyE2e = (): [string, Case][] =>
  e2e()
    .filter((item) => item.files["redocly.yaml"] !== undefined && apiDocuments(item.files).length > 0)
    .map((item, index): [string, Case] => [
      `${item.name} #${String(index)}`,
      { files: item.files, config: "redocly.yaml", documents: apiDocuments(item.files) },
    ])

interface RedoclyUnit {
  readonly file: string
  readonly name: string
  readonly entry: string
  readonly documents: Readonly<Record<string, string>>
  readonly config: unknown
}

const redoclyUnit = (): [string, Case][] =>
  json<{ cases: RedoclyUnit[] }>(join(REDOCLY, "unit.json")).cases.map((item, index): [string, Case] => [
    `${item.file} › ${item.name} #${String(index)}`,
    {
      files: { ...item.documents, "redocly.yaml": `${JSON.stringify(item.config)}\n` },
      config: "redocly.yaml",
      documents: [item.entry],
    },
  ])

const VACUUM: Readonly<Record<string, string>> = {
  "oas-recommended": "[[vacuum:oas, recommended]]",
  "oas-all": "[[vacuum:oas, all]]",
  owasp: "[[vacuum:owasp, recommended]]",
  "hard-mode": "[[vacuum:all, all]]",
  "asyncapi-all": "[[vacuum:asyncapi, all]]",
  "arazzo-all": "[[vacuum:arazzo, all]]",
  custom:
    "[[vacuum:oas, off]]\nrules:\n  info-contact: error\n  operation-tags: warn\n  my-title:\n    given: $.info\n    then:\n      field: title\n      function: truthy\n    formats: [oas3]\n  my-ids:\n    given: $.paths[*][*]\n    then:\n      field: operationId\n      function: casing\n      functionOptions: { type: camel }\n    formats: [oas3]\n",
}

/** The API documents of Redocly's e2e cases, each case in its own directory. */
const e2eDocuments = (): { files: Record<string, string>; documents: string[] } => {
  const files: Record<string, string> = {}
  const documents: string[] = []
  for (const [index, item] of e2e().entries()) {
    for (const [name, text] of Object.entries(item.files))
      if (!/redocly|lint-ignore|\.m?js$/.test(name)) files[`docs/${String(index)}/${name}`] = text
    documents.push(...apiDocuments(item.files).map((name) => `docs/${String(index)}/${name}`))
  }
  return { files, documents }
}

const vacuum = (): [string, Case][] => {
  const { files, documents } = e2eDocuments()
  return Object.entries(VACUUM).map(([name, extended]): [string, Case] => [
    name,
    { files: { ...files, "vacuum.yaml": `extends: ${extended}\n` }, config: "vacuum.yaml", documents },
  ])
}

interface ThirdPartyFixture {
  readonly documents: Readonly<Record<string, unknown>>
  readonly entry: string
}

const THIRD_PARTY: Readonly<Record<string, readonly string[]>> = {
  "rulesets-owasp": ["spectral-owasp-ruleset/src/ruleset.ts"],
  "rulesets-apisyouwonthate": ["apisyouwonthate-style-guide/src/ruleset.ts"],
  "rulesets-baloise": ["baloise-spectral-ruleset/zalando.yml", "baloise-spectral-ruleset/baloise.yml"],
  "rulesets-ibm": ["ibm-openapi-validator/packages/ruleset/src/ibm-oas.js"],
  "rulesets-azure": [
    "azure-openapi-validator/packages/rulesets/src/spectral/az-arm.ts",
    "azure-openapi-validator/packages/rulesets/src/spectral/az-dataplane.ts",
    "azure-openapi-validator/packages/rulesets/src/spectral/az-common.ts",
  ],
}

/** Each third-party ruleset of the corpus, verified on the documents of its suite's cases (one directory per case). */
const thirdParty = async (t: Tally): Promise<void> => {
  installCorpusHooks()
  for (const [suite, rulesets] of Object.entries(THIRD_PARTY)) {
    const fixtures = readdirSync(join(FIXTURES, suite))
      .filter((name) => name.endsWith(".json"))
      .flatMap((name) => json<ThirdPartyFixture[] | Record<string, unknown>>(join(FIXTURES, suite, name)))
      .filter((item): item is ThirdPartyFixture => typeof item === "object" && item !== null && "entry" in item)
    const files: Record<string, string> = {}
    const documents: string[] = []
    const bases = loadBases(join(FIXTURES, suite))
    fixtures.forEach((fixture, index) => {
      for (const [name, stored] of Object.entries(fixture.documents))
        files[`docs/${String(index)}${name}`] = documentText(stored, bases)
      documents.push(`docs/${String(index)}${fixture.entry}`)
    })
    const base = writeTree(files)
    try {
      for (const ruleset of rulesets.filter((name) => ONLY === undefined || name.includes(ONLY))) {
        const file = join(CORPUS, ruleset)
        try {
          const run = await convertAndVerify({
            file,
            from: "spectral",
            cwd: base,
            documents: documents.slice(0, LIMIT).map((name) => join(base, name)),
            acceptApproximate: ACCEPT,
            emit: t.emit,
          })
          record(t, ruleset, run)
        } catch (error) {
          if (SHOW) console.log(error)
          // a ruleset the loader rejects (as Spectral does without the suites' preprocessing) is rejected alike
          if (await rejects(file)) t.rejected++
          else t.failed.push(`${ruleset}: ${(error as Error).message.split("\n")[0] ?? ""}`)
        }
      }
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  }
}

const rcOf = (rules: unknown): string =>
  JSON.stringify({ overrides: [{ files: ["*.graphql"], parser: "@graphql-eslint/eslint-plugin", rules }] })

/** ESLint configurations with graphql-eslint: every rule of the parity's rule tests with its options, and the presets. */
const graphql = (): [string, Case][] => {
  const tests = json<{ cases: { rule: string; options?: unknown }[] }>(
    join(ROOT, "test/graphql-parity/fixtures/rule-tests.json"),
  ).cases
  const configs = new Map<string, unknown>()
  for (const test of tests) {
    const setting =
      test.options === undefined ? "error" : ["error", ...(Array.isArray(test.options) ? test.options : [test.options])]
    configs.set(`${test.rule} ${JSON.stringify(setting)}`, { [`@graphql-eslint/${test.rule}`]: setting })
  }
  const presets = ["schema-recommended", "schema-all", "schema-relay"].map((preset) => [
    `preset ${preset}`,
    { extends: [`plugin:@graphql-eslint/${preset}`] },
  ])
  return [
    ...[...configs].map(([id, rules]): [string, Case] => [
      id,
      { files: { ".eslintrc.json": rcOf(rules) }, config: ".eslintrc.json", documents: [] },
    ]),
    ...presets.map(([id, preset]): [string, Case] => [
      typeof id === "string" ? id : "",
      {
        files: { ".eslintrc.json": JSON.stringify({ overrides: [{ files: ["*.graphql"], ...(preset as object) }] }) },
        config: ".eslintrc.json",
        documents: [],
      },
    ]),
  ]
}

const print = (name: string, t: Tally): void => {
  console.log(
    `\n${name} (--emit ${t.emit}): ${String(t.configurations)} configurations, ${String(t.identical)} verified identical (${String(t.mutations)} mutations), ${String(t.rejected)} rejected as by the vendor`,
  )
  console.log(`  fidelity: ${[...t.fidelity].map(([k, v]) => `${k} ${String(v)}`).join(", ")}`)
  console.log(`  routes: ${[...t.routes].map(([k, v]) => `${k} ${String(v)}`).join(", ")}`)
  const reasons = [...t.reasons].sort((a, b) => b[1] - a[1]).slice(0, 15)
  for (const [reason, n] of reasons) console.log(`    ${String(n).padStart(5)} ${reason}`)
  for (const line of t.differing) console.log(`  DIFF ${line}`)
  for (const line of t.failed) console.log(`  FAILED ${line}`)
}

const casesSuite =
  (cases: () => [string, Case][]) =>
  async (t: Tally): Promise<void> => {
    for (const [id, item] of cases()) await runCase(t, id, item)
  }

const SUITES: Readonly<Record<string, (t: Tally) => Promise<void>>> = {
  openlint: casesSuite(openlint),
  "redocly-e2e": casesSuite(redoclyE2e),
  "redocly-unit": casesSuite(redoclyUnit),
  vacuum: casesSuite(vacuum),
  "third-party": thirdParty,
  graphql: casesSuite(graphql),
}

const valued = new Set(["--only", "--limit", "--emit"])
const selected = process.argv.slice(2).filter((arg, i, all) => !arg.startsWith("--") && !valued.has(all[i - 1] ?? ""))
let failed = false
for (const name of selected.length === 0 ? Object.keys(SUITES) : selected) {
  for (const emit of EMITS) {
    const t = tally(emit)
    await SUITES[name]?.(t)
    print(name, t)
    if (t.differing.length > 0 || t.failed.length > 0) failed = true
  }
}
process.exitCode = failed ? 1 : 0
