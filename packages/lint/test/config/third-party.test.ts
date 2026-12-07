/* oxlint-disable unicorn/no-thenable -- Spectral rule definitions have a `then` member */
// Third-party rulesets (OWASP, APIs You Won't Hate, Baloise, IBM, Azure) run from their corpus clones through the
// loader, `src/compat`'s module hook and facades, and the engine; each case must give the results Spectral
// 6.17.1 recorded (content and order), except the differences listed in KNOWN with their cause. Skipped when the
// corpus (FAST_LINT_TEST_CORPUS) is not there.

import { existsSync, realpathSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { importModule } from "../../src/compat/index.ts"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { compileRuleset, loadRuleset, type LoadedRuleset } from "../../src/config/index.ts"
import { CORPUS, installCorpusHooks } from "./support/corpus-hooks.ts"
import {
  comparable,
  difference,
  documentText,
  FIXTURES,
  lintText,
  loadBases,
  loadSuite,
  type Fixture,
} from "./support/fixtures.ts"
import { KNOWN } from "./third-party.known.ts"

const SUITES = ["rulesets-owasp", "rulesets-apisyouwonthate", "rulesets-baloise", "rulesets-ibm", "rulesets-azure"]

const modules = new Map<string, Promise<unknown>>()

const moduleOf = (file: string): Promise<unknown> => {
  const existing = modules.get(file)
  if (existing !== undefined) return existing
  const loaded = importModule(file)
  modules.set(file, loaded)
  return loaded
}

interface RuleState {
  readonly severity?: unknown
  readonly functionOptions?: readonly unknown[]
}

/** The rule as the upstream test had changed it when it linted (severity, function options). */
const withState = (rule: unknown, state: RuleState | undefined): unknown => {
  if (state === undefined) return rule
  const record = rule as Record<string, unknown>
  const then = record["then"]
  const items = (Array.isArray(then) ? then : [then]) as Record<string, unknown>[]
  const options = state.functionOptions
  const withOptions = (item: Record<string, unknown>, i: number): Record<string, unknown> => {
    const option = options?.[i]
    return option === undefined ? item : { ...item, functionOptions: option }
  }
  const updated = items.map(withOptions)
  // oxlint-disable-next-line unicorn/no-thenable -- Spectral's rule member `then`
  return { ...record, severity: state.severity, then: Array.isArray(then) ? updated : updated[0] }
}

/** A `{ corpus, export?, override? }` reference of a fixture's ruleset, resolved to the module's value. */
const referenced = async (reference: Record<string, unknown>): Promise<unknown> => {
  const value = await moduleOf(join(CORPUS, String(reference["corpus"])))
  const name = reference["export"]
  const exported: unknown = typeof name === "string" ? (value as Record<string, unknown>)[name] : value
  const picked = withState(exported, reference["state"] as RuleState | undefined)
  const override = reference["override"] as Record<string, unknown> | undefined
  if (override === undefined) return picked
  const { formats: _formats, ...rest } = picked as Record<string, unknown>
  return { ...rest, given: override["given"] }
}

const isReference = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "corpus" in value

/** The fixture's ruleset with its corpus references replaced by the modules' values. */
const definitionOf = async (value: unknown): Promise<unknown> => {
  if (isReference(value)) return referenced(value)
  if (Array.isArray(value)) return Promise.all(value.map(definitionOf))
  if (typeof value !== "object" || value === null) return value
  const entries = await Promise.all(Object.entries(value).map(async ([key, item]) => [key, await definitionOf(item)]))
  return Object.fromEntries(entries)
}

const rulesets = new Map<string, Promise<LoadedRuleset>>()

const rulesetOf = (fixture: Fixture): Promise<LoadedRuleset> => {
  const key = JSON.stringify([fixture.ruleset, fixture.rulesetPreprocess])
  const existing = rulesets.get(key)
  if (existing !== undefined) return existing
  const reference = fixture.ruleset["corpus"]
  const names = fixture.rulesetPreprocess?.deleteRuleProperties
  const loaded =
    typeof reference === "string" && reference.endsWith(".yml")
      ? loadRuleset(join(CORPUS, reference))
      : definitionOf(fixture.ruleset).then((definition) =>
          compileRuleset(definition, names === undefined ? {} : { ignoreRuleProperties: names }),
        )
  rulesets.set(key, loaded)
  return loaded
}

const require = createRequire(import.meta.url)
let currentFile: string | undefined

/** Upstream test files that call `jest.resetModules()` after each test. */
const RESET_PER_TEST: ReadonlySet<string> = new Set([
  "test/rules/circular-refs.test.js",
  "test/rules/no-operation-requestbody.test.js",
  "test/rules/property-consistent-name-and-type.test.js",
])

/**
 * The corpus as `require.cache` keys it: Node records the real path of a module, so a corpus reached through a
 * symbolic link (FAST_LINT_TEST_CORPUS or the default path pointing at a linked checkout) is matched by its target.
 */
const CACHED_CORPUS = existsSync(CORPUS) ? realpathSync(CORPUS) : CORPUS

/**
 * Each upstream test file runs with fresh modules, as Jest gives each test file its own module registry: some rule
 * functions keep state across documents in module variables (IBM's `visitedProperties`). CommonJS modules of the
 * corpus are dropped from the require cache (ES modules cannot be).
 */
const freshModulesFor = (fixture: Fixture): void => {
  const file = (fixture as { source?: { file?: string } }).source?.file
  if (file === currentFile && !RESET_PER_TEST.has(file ?? "")) return
  currentFile = file
  modules.clear()
  rulesets.clear()
  for (const key of Object.keys(require.cache))
    if (key.startsWith(CACHED_CORPUS)) Reflect.deleteProperty(require.cache, key)
}

const run = async (fixture: Fixture, bases: Readonly<Record<string, unknown>>): Promise<string | undefined> => {
  freshModulesFor(fixture)
  const recorded = fixture.spectral.results
  if (recorded === undefined) return `no Spectral results recorded: ${JSON.stringify(fixture.spectral.error)}`
  const ruleset = await rulesetOf(fixture)
  const text = documentText(fixture.documents[fixture.entry], bases)
  const root = join(CORPUS, fixture.cwd ?? "")
  // `resolver: "none"`: the harness's Spectral has a resolver that finds no reference (Azure's `noopResolver`)
  const references = fixture.resolver === "none" ? "ignore" : "follow"
  const results = await lintText(ruleset, text, fixture.anonymous === true ? null : fixture.entry, { root, references })
  return difference(comparable(results, root), recorded)
}

const available = existsSync(CORPUS)

for (const suite of SUITES) {
  const directory = join(FIXTURES, suite)
  const fixtures = available ? loadSuite(directory) : []
  const bases = available ? loadBases(directory) : {}
  const outcomes: { id: string; difference: string | undefined }[] = []
  describe.skipIf(!available)(suite, () => {
    installCorpusHooks()
    for (const fixture of fixtures) {
      it(fixture.id, async () => {
        let diff: string | undefined
        try {
          diff = await run(fixture, bases)
        } catch (error) {
          diff = `failed: ${error instanceof Error ? error.message : String(error)}`
        }
        outcomes.push({ id: fixture.id, difference: diff })
        if (diff !== undefined && process.env["SHOW"] !== undefined) console.log(`DIFF ${fixture.id}: ${diff}`)
        if (KNOWN[fixture.id] === undefined) expect(diff).toBeUndefined()
        else expect(diff).toBeDefined()
      })
    }
    afterAll(() => {
      const passed = outcomes.filter((outcome) => outcome.difference === undefined).length
      console.log(`${suite}: ${passed}/${outcomes.length} equal to Spectral 6.17.1`)
    })
  })
}
