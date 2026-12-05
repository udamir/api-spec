// Converts the Arazzo function tests of `@stoplight/spectral-rulesets` (Spectral v6.17.1,
// packages/rulesets/src/arazzo/functions/__tests__/*.test.ts) into fast-lint fixtures, and records Spectral 6.17.1's
// outcome for each.
//
// Spectral's Arazzo ruleset has no `testRule` scenarios: its tests call each rule function directly
// (`runRule(target)`, `runSchema(target)`) and assert on the returned results. The upstream test files are imported
// under Node with the Jest globals replaced by a small runner whose `expect` evaluates the assertions on Spectral's
// own results, and with each tested function replaced by a recorder that calls the function of the npm
// `@stoplight/spectral-rulesets` 1.23.1 build (the oracle). Every call is one case, kept twice:
//
// - as a function case (`packages/functions/test/fixtures/spectral-arazzo`): the function, its input, options and
//   detected formats, Spectral's outcome (results or a throw) and the upstream assertions made in its test, marked
//   with a divergence when one of them does not hold for Spectral 6.17.1;
// - as a rule scenario (`packages/rulesets/test/fixtures/spectral-arazzo`), converted the way
//   spectral-rulesets-convert.ts converts the OAS and AsyncAPI scenarios: the ruleset extends `spectral:asyncapi`,
//   `spectral:oas` and `spectral:arazzo` with every rule off and turns on the rule that uses the function; the
//   document is the input (with `arazzo: 1.0.0` added when it has no `arazzo` member, so that the ruleset applies;
//   a workflow, the input of the rules given `$.workflows[*]`, is placed in `workflows`), linted as
//   `JSON.stringify(document)` without a source, and Spectral's full results (or the error its lint throws) are
//   recorded.
//
// Usage: node scripts/convert/spectral-arazzo-convert.ts
// Reads $FAST_LINT_TEST_CORPUS/spectral, writes packages/functions/test/fixtures/spectral-arazzo and
// packages/rulesets/test/fixtures/spectral-arazzo.

import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import type { createRequire } from "node:module"
import { basename, join, relative } from "node:path"
import { pathToFileURL } from "node:url"

import {
  installHooks,
  licenceNotice,
  RECORDER,
  requirePackage,
  ROOT,
  setRecorder,
  SPECTRAL,
  spectralSource,
  toJson,
} from "./spectral-rulesets-loader.ts"
import { core, plainResult, rulesets, type Result } from "./spectral-rulesets-oracle.ts"

const TESTS = join(SPECTRAL, "packages/rulesets/src/arazzo/functions/__tests__")
const FUNCTIONS_SRC = join(SPECTRAL, "packages/rulesets/src/arazzo/functions")
const FUNCTION_OUT = join(ROOT, "packages/functions/test/fixtures/spectral-arazzo")
const RULE_OUT = join(ROOT, "packages/rulesets/test/fixtures/spectral-arazzo")

/** A value of Spectral's untyped CommonJS modules. */
type Js = ReturnType<ReturnType<typeof createRequire>>

const oracle = requirePackage("@stoplight/spectral-rulesets/dist/arazzo/functions") as Js
const formats = requirePackage("@stoplight/spectral-formats") as Js
const ruleset = rulesets.arazzo as Js

/** The rule of `spectral:arazzo` that calls a function, and the rule's `given`. */
const ruleOf = (name: string): { readonly rule: string; readonly given: string } => {
  for (const [rule, definition] of Object.entries<Js>(ruleset["rules"])) {
    const then = Array.isArray(definition["then"]) ? definition["then"][0] : definition["then"]
    if (then.function === oracle[name]) return { rule, given: definition["given"] }
  }
  throw new Error(`no rule uses ${name}`)
}

const formatName = (format: unknown): string =>
  Object.entries<unknown>(formats).find(([, value]) => value === format)?.[0] ?? "<unknown>"

// Jest stand-ins -------------------------------------------------------------------------------------------------

interface Assertion {
  readonly matcher: string
  readonly expected: unknown
  readonly holds: boolean
}

interface Case {
  readonly test: string
  readonly function: string
  readonly input: unknown
  readonly options: unknown
  readonly formats: readonly string[] | null
  readonly outcome: { readonly results: unknown } | { readonly error: string }
  readonly assertions: Assertion[]
}

const tests: { readonly name: string; readonly run: () => void }[] = []
const frames: string[] = []
const state: { test: string; cases: Case[]; testCases: Case[] } = { test: "", cases: [], testCases: [] }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

/** Jest's `toMatchObject`: every expected member matches, arrays element by element with the same length. */
const matches = (actual: unknown, expected: unknown): boolean => {
  if (Array.isArray(expected))
    return Array.isArray(actual) && actual.length === expected.length && expected.every((e, i) => matches(actual[i], e))
  if (isRecord(expected))
    return isRecord(actual) && Object.entries(expected).every(([key, value]) => matches(actual[key], value))
  return Object.is(actual, expected)
}

const MATCHERS: Readonly<Record<string, (actual: unknown, expected: unknown) => boolean>> = {
  toHaveLength: (actual, expected) => isRecord(actual) && actual["length"] === expected,
  toMatchObject: matches,
  toContain: (actual, expected) =>
    typeof actual === "string" ? actual.includes(String(expected)) : Array.isArray(actual) && actual.includes(expected),
  toBeUndefined: (actual) => actual === undefined,
}

const assertion = (subject: unknown, negated: boolean) =>
  Object.fromEntries(
    Object.entries(MATCHERS).map(([matcher, check]) => [
      matcher,
      (expected?: unknown) => {
        const holds = check(subject, expected) !== negated
        state.testCases.at(-1)?.assertions.push({ matcher: `${negated ? "not." : ""}${matcher}`, expected, holds })
      },
    ]),
  )

const it = (name: string, run: () => void): void => {
  tests.push({ name: [...frames, name].join(" > "), run })
}

const installJest = (): void => {
  const globals: Record<string, unknown> = {
    describe: (name: string, body: () => void) => {
      frames.push(name)
      try {
        body()
      } finally {
        frames.pop()
      }
    },
    it,
    test: it,
    expect: (subject: unknown) => ({ ...assertion(subject, false), not: assertion(subject, true) }),
    jest: { fn: () => () => undefined },
  }
  for (const [name, value] of Object.entries(globals)) Reflect.set(globalThis, name, value)
}

/** The recorder standing in for a tested function: Spectral's function on the same arguments, the call recorded. */
const record = (name: string, input: unknown, options: unknown, context: Js): unknown => {
  const set = context?.["document"]?.formats
  const recorded = {
    test: state.test,
    function: name,
    input: JSON.parse(JSON.stringify(input)),
    options: options ?? null,
    formats: set instanceof Set ? [...set].map(formatName) : null,
    assertions: [],
  }
  try {
    const results = oracle[name](input, options, context)
    state.testCases.push({ ...recorded, outcome: { results: results ?? null } })
    return results
  } catch (error) {
    state.testCases.push({ ...recorded, outcome: { error: error instanceof Error ? error.message : String(error) } })
    throw error
  }
}

// Rule scenarios -------------------------------------------------------------------------------------------------

const RULESET_REFERENCES = [
  ["spectral:asyncapi", "off"],
  ["spectral:oas", "off"],
  ["spectral:arazzo", "off"],
]

/** The document a rule scenario lints: the input as an Arazzo 1.0 document. */
const documentOf = (input: unknown, given: string): unknown => {
  if (!isRecord(input) || Array.isArray(input)) return input
  if (given === "$.workflows[*]" && !("workflows" in input)) return { arazzo: "1.0.0", workflows: [input] }
  return "arazzo" in input ? input : { arazzo: "1.0.0", ...input }
}

const lint = async (rule: string, text: string): Promise<{ results: Result[] } | { error: string }> => {
  try {
    const spectral = new core.Spectral()
    spectral.setRuleset({
      extends: [
        [rulesets.asyncapi, "off"],
        [rulesets.oas, "off"],
        [rulesets.arazzo, "off"],
      ],
      rules: { [rule]: true },
    })
    const identity = { source: (value: string) => value, message: (value: string) => value }
    return { results: (await spectral.run(text)).map((result) => plainResult(result, identity)) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

// Conversion -----------------------------------------------------------------------------------------------------

const runTests = (): string[] => {
  const failures: string[] = []
  for (const test of tests.splice(0)) {
    state.test = test.name
    state.testCases = []
    try {
      test.run()
    } catch (error) {
      failures.push(`${test.name}: ${error instanceof Error ? error.message : String(error)}`)
    }
    state.cases.push(...state.testCases)
  }
  return failures
}

const divergenceOf = (entry: Case): string | undefined => {
  const broken = entry.assertions.findIndex((a) => !a.holds)
  return broken < 0
    ? undefined
    : `assertion ${broken} (${entry.assertions[broken]?.matcher}) does not hold for Spectral 6.17.1`
}

const source = (file: string, test: string) => {
  const src = spectralSource()
  return {
    suite: "spectral",
    repository: src.repository,
    commit: src.commit,
    file: relative(SPECTRAL, file),
    case: test,
  }
}

const functionFixture = (file: string, entry: Case, index: number) => {
  const divergence = divergenceOf(entry)
  return {
    id: `spectral-arazzo/${entry.function}#${index}`,
    source: source(file, entry.test),
    type: "function",
    function: entry.function,
    input: entry.input,
    options: entry.options,
    formats: entry.formats,
    expect: {
      assertions: entry.assertions.map(({ matcher, expected }) => ({
        matcher,
        ...(expected === undefined ? {} : { expected }),
      })),
    },
    spectral: { version: "6.17.1", ...entry.outcome },
    ...(divergence === undefined ? {} : { divergence }),
  }
}

const ruleFixture = async (file: string, entry: Case, index: number) => {
  const { rule, given } = ruleOf(entry.function)
  const text = JSON.stringify(documentOf(entry.input, given))
  return {
    id: `spectral-rulesets/arazzo/${rule}#${index}`,
    source: source(file, entry.test),
    type: "lint",
    rule,
    function: entry.function,
    ruleset: { extends: RULESET_REFERENCES, rules: { [rule]: true } },
    documents: { document: text },
    entry: "document",
    parser: "yaml",
    sourceless: true,
    spectral: { version: "6.17.1", ...(await lint(rule, text)) },
  }
}

const recorderSource = (name: string): string =>
  `export default (...args) => globalThis.${RECORDER}(${JSON.stringify(name)}, ...args)`

const notice = (what: string) =>
  licenceNotice(
    "Spectral Arazzo function tests",
    `The fixtures in this folder are converted by \`scripts/convert/spectral-arazzo-convert.ts\` from the Arazzo function tests of {source}, \`packages/rulesets/src/arazzo/functions/__tests__\`. ${what}`,
  )

const main = async (): Promise<void> => {
  installHooks({
    shims: {
      "@stoplight/types": "export const DeepPartial = undefined",
      "@stoplight/spectral-core": "export const IFunctionResult = undefined",
    },
    relative: (path) => {
      if (path === join(FUNCTIONS_SRC, "types/arazzoTypes"))
        return { source: "export const ArazzoSpecification = undefined" }
      if (path.startsWith(`${FUNCTIONS_SRC}/arazzo`)) return { source: recorderSource(basename(path)) }
      return undefined
    },
  })
  installJest()
  setRecorder(record)
  for (const out of [FUNCTION_OUT, RULE_OUT]) {
    rmSync(out, { recursive: true, force: true })
    mkdirSync(out, { recursive: true })
  }
  const failures: string[] = []
  const counts: string[] = []
  const indexes = new Map<string, number>()
  for (const name of readdirSync(TESTS)
    .filter((f) => f.endsWith(".test.ts"))
    .sort()) {
    const file = join(TESTS, name)
    state.cases = []
    await import(pathToFileURL(file).href)
    failures.push(...runTests())
    const functionFixtures = []
    const ruleFixtures = []
    for (const entry of state.cases) {
      const index = indexes.get(entry.function) ?? 0
      indexes.set(entry.function, index + 1)
      functionFixtures.push(functionFixture(file, entry, index))
      ruleFixtures.push(await ruleFixture(file, entry, index))
    }
    const out = `${basename(name, ".test.ts")}.json`
    writeFileSync(join(FUNCTION_OUT, out), toJson(functionFixtures))
    writeFileSync(join(RULE_OUT, out), toJson(ruleFixtures))
    counts.push(`${basename(name, ".test.ts")} ${functionFixtures.length}`)
  }
  writeFileSync(
    join(FUNCTION_OUT, "LICENSE-NOTICE.md"),
    notice(
      "Each fixture keeps the function, its input, options and formats, the upstream assertions and the outcome recorded with Spectral 6.17.1.",
    ),
  )
  writeFileSync(
    join(RULE_OUT, "LICENSE-NOTICE.md"),
    notice(
      "Each fixture lints the input as an Arazzo document with the rule that uses the function, and keeps the results recorded with Spectral 6.17.1.",
    ),
  )
  console.log(`spectral-arazzo: ${counts.join(", ")}`)
  for (const failure of failures) console.log(`  test failed while recording: ${failure}`)
}

await main()
