// Converts the core-function cases of `@stoplight/spectral-functions` (Spectral v6.17.1,
// packages/functions/src/__tests__/*.test.ts) into fast-lint fixtures (design 10 §10.4, `type: "lint"`), and records
// Spectral 6.17.1's full results (or its error) for each.
//
// The upstream Jest files are imported under Node with Jest's globals replaced by a recorder
// (spectral-functions-jest.ts), the tested functions by the npm `@stoplight/spectral-functions` 1.11.1 build and
// `testFunction(fn, input, opts, rule)` by a recorder that runs it the way upstream does: a ruleset with the single
// rule `my-rule` (`given: "$"`, then `rule`, `then.function: fn`, `then.functionOptions: opts`), the input linted as
// `JSON.stringify(input)` without a source (Spectral parses it with its YAML parser) or as the given `Document`.
// Each call is one fixture case; the assertions made on its result are kept as the upstream expectation. Upstream
// projects the results with code `my-rule` to `{ path, message }` before asserting.
//
// Usage: node scripts/convert/spectral-functions-convert.ts
// Reads $FAST_LINT_TEST_CORPUS/spectral, writes packages/functions/test/fixtures/spectral-functions.

import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { basename, join, relative } from "node:path"
import { pathToFileURL } from "node:url"

import { assertions, installJest, resetJest, tests } from "./spectral-functions-jest.ts"
import { encode, evaluate, type Case, type Outcome } from "./spectral-functions-record.ts"
import {
  installHooks,
  licenceNotice,
  RECORDER,
  ROOT,
  setRecorder,
  SPECTRAL,
  spectralSource,
  toJson,
} from "./spectral-rulesets-loader.ts"
import {
  core,
  FUNCTIONS_DIST,
  isDocument,
  parserName,
  plainResult,
  requireFunctions,
} from "./spectral-rulesets-oracle.ts"

const OUT = join(ROOT, "packages/functions/test/fixtures/spectral-functions")
const FUNCTIONS_SRC = join(SPECTRAL, "packages/functions/src")
const TESTS = join(FUNCTIONS_SRC, "__tests__")
const RULE = "my-rule"

const functions = requireFunctions()
const functionName = (fn: unknown): string =>
  Object.entries(functions).find(([, value]) => value === fn)?.[0] ?? "<unknown function>"

interface State {
  file: string
  test: string
  cases: Case[]
  bySubject: WeakMap<object, Case>
  testCases: Case[]
}

const state: State = { file: "", test: "", cases: [], bySubject: new WeakMap(), testCases: [] }

const identity = { source: (text: string) => text, message: (text: string) => text }

const inputOf = (input: unknown) => {
  if (!isDocument(input)) {
    return { text: JSON.stringify(input) ?? null, parser: "yaml" as const, sourceless: true, dataOverride: false }
  }
  return {
    text: input.input,
    parser: parserName(input.parser),
    sourceless: input.source === null,
    dataOverride: Object.getOwnPropertyDescriptor(input, "data") !== undefined,
  }
}

const execute = async (ruleset: unknown, input: unknown): Promise<Outcome> => {
  try {
    const spectral = new core.Spectral()
    spectral.setRuleset(ruleset)
    const results = await spectral.run(isDocument(input) ? input : JSON.stringify(input))
    return { results: results.map((r) => plainResult(r, identity)) }
  } catch (error) {
    return { error }
  }
}

/** The recorder standing in for upstream's `testFunction(fn, input, opts = null, rule)`. */
const testFunction = (fn: unknown, input: unknown, opts: unknown = null, rule?: Record<string, unknown>) => {
  const then = typeof rule?.["then"] === "object" ? rule["then"] : {}
  // oxlint-disable-next-line unicorn/no-thenable -- `then` is a Spectral rule member
  const definition = { given: "$", ...rule, then: { ...then, function: fn, functionOptions: opts } }
  const record: Case = {
    file: state.file,
    test: state.test,
    function: functionName(fn),
    // oxlint-disable-next-line unicorn/no-thenable -- `then` is a Spectral rule member
    rule: { given: "$", ...rule, then: { ...then, function: functionName(fn), functionOptions: opts } },
    input: inputOf(input),
    assertions: [],
    outcome: { results: [] },
  }
  state.cases.push(record)
  state.testCases.push(record)
  const promise = execute({ rules: { [RULE]: definition } }, input).then((outcome) => {
    record.outcome = outcome
    if ("error" in outcome) throw outcome.error
    const projected = outcome.results.filter((r) => r.code === RULE).map((r) => ({ path: r.path, message: r.message }))
    state.bySubject.set(projected, record)
    return projected
  })
  state.bySubject.set(promise, record)
  return promise
}

const TESTER = `export default (...args) => globalThis.${RECORDER}(...args)`

/** Runs one collected test and attaches its assertions to the cases whose results they were made on. */
const runTest = async (name: string, run: () => Promise<void>): Promise<string | undefined> => {
  state.test = name
  state.testCases = []
  let failure: string | undefined
  try {
    await run()
  } catch (error) {
    failure = `${name}: ${error instanceof Error ? error.message : String(error)}`
  }
  for (const assertion of assertions.splice(0)) {
    const subject = assertion.subject
    const target = typeof subject === "object" && subject !== null ? state.bySubject.get(subject) : undefined
    ;(target ?? state.testCases.at(-1))?.assertions.push(assertion)
  }
  return failure
}

const convertFile = async (file: string): Promise<string[]> => {
  resetJest()
  state.file = relative(SPECTRAL, file)
  await import(pathToFileURL(file).href)
  const failures: string[] = []
  for (const test of tests) {
    const failure = await runTest(test.name, test.run)
    if (failure !== undefined) failures.push(failure)
  }
  return failures
}

const fixture = (record: Case, index: number) => {
  const src = spectralSource()
  const name = basename(record.file, ".test.ts")
  const expectation = evaluate(record)
  const rule = encode(record.rule)
  return {
    id: `spectral-functions/${name}#${index}`,
    source: { suite: "spectral", repository: src.repository, commit: src.commit, file: record.file, case: record.test },
    type: "lint",
    function: record.function,
    ruleset: { rules: { [RULE]: rule.value } },
    documents: { document: record.input.text },
    entry: "document",
    parser: record.input.parser,
    ...(record.input.sourceless ? { sourceless: true } : {}),
    ...(rule.special || record.input.dataOverride
      ? { requires: requirements(rule.special, record.input.dataOverride) }
      : {}),
    expect: { filter: { code: RULE }, project: ["path", "message"], assertions: expectation.assertions },
    spectral: { version: "6.17.1", ...expectation.spectral },
    ...(expectation.divergence === undefined ? {} : { divergence: expectation.divergence }),
  }
}

const requirements = (jsRuleset: boolean, dataOverride: boolean): string[] => [
  ...(jsRuleset ? ["js-ruleset"] : []),
  ...(dataOverride ? ["document-data-override"] : []),
]

const main = async (): Promise<void> => {
  installHooks({
    shims: {
      "@stoplight/spectral-test-utils/matchers": "export {}",
      "es-aggregate-error": "export default globalThis.AggregateError",
    },
    relative: (path) =>
      path.endsWith(join("__tests__", "__helpers__", "tester"))
        ? { source: TESTER }
        : path.startsWith(`${FUNCTIONS_SRC}/`)
          ? { file: join(FUNCTIONS_DIST, relative(FUNCTIONS_SRC, path)) }
          : undefined,
  })
  installJest()
  setRecorder(testFunction)
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(OUT, { recursive: true })
  const failures: string[] = []
  const files = readdirSync(TESTS)
    .filter((f) => f.endsWith(".test.ts"))
    .sort()
  const counts: string[] = []
  for (const file of files) {
    state.cases = []
    failures.push(...(await convertFile(join(TESTS, file))))
    const fixtures = state.cases.map(fixture)
    counts.push(`${basename(file, ".test.ts")} ${fixtures.length}`)
    writeFileSync(join(OUT, `${basename(file, ".test.ts")}.json`), toJson(fixtures))
  }
  writeFileSync(
    join(OUT, "LICENSE-NOTICE.md"),
    licenceNotice(
      "Spectral core-function cases",
      "The fixtures in this folder are converted by `scripts/convert/spectral-functions-convert.ts` from the core-function tests of {source}, `packages/functions/src/__tests__`. Each fixture keeps the function, its options, the input, the upstream assertions and the result or error recorded with Spectral 6.17.1.",
    ),
  )
  console.log(`spectral-functions: ${counts.join(", ")}`)
  for (const failure of failures) console.log(`  test failed while recording: ${failure}`)
}

await main()
