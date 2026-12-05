// Converts graphql-eslint 4.4.2's own rule tests of the schema rules in scope (`src/rules/<id>/index.test.ts` and
// `__tests__/<id>.spec.ts` of the corpus checkout, MIT) into fixtures, plus the rules' documentation examples
// (`meta.docs.examples`) and aspec's seed cases (`graphql-parity/seeds/<id>.graphql`) for the graphql-js rules that
// graphql-eslint does not test. The test files are executed with a capturing stand-in for graphql-eslint's
// RuleTester (copied to a temporary directory, the rule modules replaced by their ids), and every case goes through
// the RuleTester's own normalisation (default names, trailing blank lines, case `parserOptions` as the only
// `languageOptions`). The expected problems are the pinned graphql-eslint's for the case (the oracle), checked
// against the test's declared errors (count and literal messages). Operation-document cases are dropped (out of
// scope), with the reason counted.
//
//   node scripts/convert/graphql-eslint-rule-tests.ts
//   → graphql-parity/fixtures/rule-tests.json

import {
  copyFileSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative } from "node:path"
import { pathToFileURL } from "node:url"

import {
  CHECKOUT,
  decodeOptions,
  encodeOptions,
  IN_SCOPE,
  isOperationDocument,
  lint,
  PARITY,
  plugin,
  PLUGIN_ENTRY,
  type Problem,
  ROOT_TOKEN,
  type Run,
  VERSIONS,
} from "./graphql-eslint-shared.ts"
import type { ParityCase } from "../../graphql-parity/src/index.ts"
import { formatJson, sourceOf } from "./rulesets-shared-oracle.ts"

const OUT = join(PARITY, "fixtures/rule-tests.json")
const SEEDS = join(PARITY, "seeds")

/** A captured `ruleTester.run` call. */
interface Captured {
  readonly ruleId: string
  readonly testerParserOptions?: Record<string, unknown>
  readonly valid: readonly (string | Record<string, unknown>)[]
  readonly invalid: readonly Record<string, unknown>[]
}

type Case = ParityCase

const skipped: Record<string, number> = {}
const skip = (reason: string): void => {
  skipped[reason] = (skipped[reason] ?? 0) + 1
}

// --- the capturing RuleTester -------------------------------------------------------------------------------------

const TESTER = `
import { readFileSync } from "node:fs"
export class RuleTester {
  constructor(config = {}) { this.config = config }
  fromMockFile(path) { return readFileSync(${JSON.stringify(join(CHECKOUT, "__tests__/mocks"))} + "/" + path, "utf8") }
  run(ruleId, _rule, tests) {
    globalThis.__graphqlEslintRuns.push({
      ruleId, testerParserOptions: this.config.languageOptions?.parserOptions, valid: tests.valid, invalid: tests.invalid,
    })
  }
}
`

const TEST_UTILS = `
import { RuleTester } from "@theguild/eslint-rule-tester"
export const DEFAULT_CONFIG = { languageOptions: {} }
export const ParserOptionsForTests = undefined
export const ruleTester = new RuleTester(DEFAULT_CONFIG)
export function withSchema({ code, ...rest }) {
  return { code, parserOptions: { graphQLConfig: { schema: code } }, ...rest }
}
`

const ruleModule = (id: string): string => {
  const source = readFileSync(join(CHECKOUT, "src/rules", id, "index.ts"), "utf8")
  const ruleId = /export const RULE_ID = '([^']+)'/.exec(source)?.[1]
  return `import plugin from ${JSON.stringify(pathToFileURL(PLUGIN_ENTRY).href)}
export const rule = plugin.rules[${JSON.stringify(id)}]
export const RULE_ID = ${JSON.stringify(ruleId ?? id)}
export const RuleOptions = undefined
`
}

/** The test file of a rule in the checkout, relative to it. */
const testFileOf = (id: string): string | undefined =>
  [`src/rules/${id}/index.test.ts`, `__tests__/${id}.spec.ts`].find((file) => existsSync(join(CHECKOUT, file)))

const write = (file: string, text: string): void => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}

/** Runs one test file against the capturing RuleTester in a fresh copy of the test layout. */
const capture = async (file: string): Promise<Captured[]> => {
  const dir = mkdtempSync(join(tmpdir(), "graphql-eslint-tests-"))
  try {
    write(join(dir, "node_modules/@theguild/eslint-rule-tester/package.json"), '{"type":"module","main":"index.js"}')
    write(join(dir, "node_modules/@theguild/eslint-rule-tester/index.js"), TESTER)
    write(join(dir, "__tests__/test-utils.js"), TEST_UTILS)
    write(join(dir, "package.json"), '{"type":"module"}')
    write(
      join(dir, "src/rules/graphql-js-validation.js"),
      `import plugin from ${JSON.stringify(pathToFileURL(PLUGIN_ENTRY).href)}\nexport const GRAPHQL_JS_VALIDATIONS = plugin.rules\n`,
    )
    if (file.startsWith("src/rules/")) write(join(dir, dirname(file), "index.js"), ruleModule(file.split("/")[2] ?? ""))
    const text = readFileSync(join(CHECKOUT, file), "utf8")
    const prelude = `const __dirname = ${JSON.stringify(join(CHECKOUT, dirname(file)))};\n`
    write(join(dir, file), /\b__dirname\b/.test(text) ? prelude + text : text)
    const runs: Captured[] = []
    Object.assign(globalThis, { __graphqlEslintRuns: runs })
    await import(pathToFileURL(join(dir, file)).href)
    return runs
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// --- normalisation as graphql-eslint's RuleTester does it ---------------------------------------------------------

const removeTrailingBlankLines = (text: string): string => text.replace(/^\s*\n/, "").trimEnd()

/** Absolute checkout paths in parser options and file names become `<root>/…`. */
const relativize = <T>(value: T): T => JSON.parse(JSON.stringify(value ?? null).replaceAll(CHECKOUT, ROOT_TOKEN)) as T

/** Files a case reads: schema and document pointers (paths or globs) of its parser options, and its file name. */
const filesOf = (parserOptions: readonly unknown[], filename: string | undefined): Record<string, string> => {
  const strings = (value: unknown): string[] =>
    typeof value === "string"
      ? [value]
      : typeof value === "object" && value !== null
        ? Object.values(value).flatMap(strings)
        : []
  const pointers = strings(parserOptions).filter((s) => s.startsWith(ROOT_TOKEN) || s.startsWith("./"))
  const files: Record<string, string> = {}
  for (const pointer of [...pointers, ...(filename === undefined ? [] : [filename])]) {
    const pattern = pointer.replace(ROOT_TOKEN, CHECKOUT).replace(/^\.\//, `${CHECKOUT}/`)
    for (const match of globSync(pattern)) files[relative(CHECKOUT, match)] = readFileSync(match, "utf8")
  }
  return files
}

interface Declared {
  readonly count: number | null
  readonly messages: readonly string[]
}

const declaredOf = (errors: unknown): Declared => {
  if (typeof errors === "number") return { count: errors, messages: [] }
  if (!Array.isArray(errors)) return { count: null, messages: [] }
  const messages = errors.map((e: unknown) => (typeof e === "string" ? e : (e as { message?: unknown }).message))
  return { count: errors.length, messages: messages.filter((m): m is string => typeof m === "string") }
}

const mismatchOf = (declared: Declared, expected: readonly Problem[]): string | undefined => {
  if (declared.count !== null && declared.count !== expected.length)
    return `declares ${declared.count} errors, the oracle reports ${expected.length}`
  const missing = declared.messages.filter((m) => !expected.some((p) => p.message === m))
  return missing.length === 0 ? undefined : `declared messages not reported: ${JSON.stringify(missing)}`
}

/** The snapshot file graphql-eslint's RuleTester writes for a test file. */
const snapshotFileOf = (file: string): string =>
  file.startsWith("src/rules/")
    ? join(CHECKOUT, dirname(file), "snapshot.md")
    : join(CHECKOUT, "__tests__/__snapshots__", (file.split("/").at(-1) ?? "").replace(/\.ts$/, ".md"))

/** The start (line, column) of every error of each invalid case in a snapshot file, by case name. */
const snapshotLocations = (file: string): Map<string, string[]> => {
  const out = new Map<string, string[]>()
  if (!existsSync(file)) return out
  const text = readFileSync(file, "utf8")
  for (const [, name = "", body = ""] of text.matchAll(
    /^exports\[`.+? > invalid > (.+?) 1`\] = `\n([\s\S]*?)\n`;$/gm,
  )) {
    const starts = body
      .split(/^#### ❌ Error.*$/m)
      .slice(1)
      .map((section) => {
        const lines = section.split("\n")
        const at = lines.findIndex((l) => /^\s*>\s*\d+ \|/.test(l))
        const line = />\s*(\d+) \|/.exec(lines[at] ?? "")?.[1] ?? "?"
        const marker = lines[at + 1] ?? ""
        const column = marker.indexOf("^") - (marker.indexOf("|") + 2) + 1
        return `${line}:${marker.includes("^") ? column : "?"}`
      })
    out.set(name.replaceAll("\\`", "`"), starts)
  }
  return out
}

const snapshots = new Map<string, Map<string, string[]>>()
let snapshotChecked = 0

/** Where the oracle's start positions differ from the test's snapshot (graphql-eslint's own run under ESLint 9). */
const snapshotMismatch = (draft: Omit<Draft, "declaredErrors">, expected: readonly Problem[]): string | undefined => {
  if (draft.valid || !draft.source.startsWith("graphql-eslint:") || draft.source === "graphql-eslint:docs")
    return undefined
  const file = draft.source.slice("graphql-eslint:".length)
  const locations = snapshots.get(file) ?? snapshotLocations(snapshotFileOf(file))
  snapshots.set(file, locations)
  const recorded = locations.get(draft.name)
  if (recorded === undefined) return undefined
  snapshotChecked++
  const actual = expected.map((p) => `${p.line}:${p.column}`)
  return JSON.stringify(actual) === JSON.stringify(recorded)
    ? undefined
    : `snapshot starts ${JSON.stringify(recorded)}, the oracle ${JSON.stringify(actual)}`
}

type Draft = Omit<Case, "expected" | "mismatch" | "declared"> & { readonly declaredErrors: Declared }

const runOf = (draft: Draft): Run => ({
  code: draft.code,
  rules: { [`@graphql-eslint/${draft.rule}`]: decodeOptions(draft.options) },
  parserOptions: draft.parserOptions.map((o) => o ?? undefined),
  ...(draft.filename === undefined ? {} : { filename: draft.filename }),
  ...(draft.files === undefined ? {} : { files: draft.files }),
})

/** The oracle's problems for a draft, or undefined (counted) when the case is out of scope or the oracle throws. */
const finish = (draft: Draft): Case | undefined => {
  if (isOperationDocument(draft.code)) {
    skip("operation document (out of scope)")
    return undefined
  }
  let expected: Problem[]
  try {
    expected = lint(runOf(draft))
  } catch (error) {
    skip(`graphql-eslint throws: ${(error as Error).message.split("\n")[0] ?? ""}`)
    return undefined
  }
  const { declaredErrors, ...rest } = draft
  const mismatch = mismatchOf(declaredErrors, expected) ?? snapshotMismatch(rest, expected)
  return { ...rest, declared: declaredErrors.count, expected, ...(mismatch === undefined ? {} : { mismatch }) }
}

interface Entry {
  readonly item: string | Record<string, unknown>
  readonly index: number
  readonly valid: boolean
}

const draftOf = (run: Captured, source: string, { item, index, valid }: Entry): Draft => {
  const test = typeof item === "string" ? { code: item } : item
  const code = valid ? String(test["code"]) : removeTrailingBlankLines(String(test["code"]))
  const name =
    typeof test["name"] === "string" && test["name"] !== ""
      ? test["name"]
      : `${valid ? "Valid" : "Invalid"} #${index + 1}`
  const parserOptions = relativize([
    run.testerParserOptions ?? null,
    (test["parserOptions"] as Record<string, unknown> | undefined) ?? null,
  ])
  const filename =
    typeof test["filename"] === "string" ? relativize(test["filename"]).replace(`${ROOT_TOKEN}/`, "") : undefined
  const files = filesOf(parserOptions, typeof test["filename"] === "string" ? relativize(test["filename"]) : undefined)
  return {
    rule: run.ruleId,
    source,
    name,
    valid,
    code,
    options: encodeOptions(test["options"] ?? []) as unknown[],
    parserOptions,
    ...(filename === undefined ? {} : { filename }),
    ...(Object.keys(files).length === 0 ? {} : { files }),
    declaredErrors: valid ? { count: 0, messages: [] } : declaredOf(test["errors"]),
  }
}

const fromTests = async (id: string): Promise<Draft[]> => {
  const file = testFileOf(id)
  if (file === undefined) return []
  const runs = await capture(file)
  return runs.flatMap((run) => [
    ...run.valid.map((item, i) => draftOf(run, `graphql-eslint:${file}`, { item, index: i, valid: true })),
    ...run.invalid.map((item, i) => draftOf(run, `graphql-eslint:${file}`, { item, index: i, valid: false })),
  ])
}

/** The documentation examples: the example is its own schema (as `withSchema`), `usage` its options. */
const fromDocs = (id: string): Draft[] =>
  (plugin.rules[id]?.meta.docs?.examples ?? []).map((example, i) => ({
    rule: id,
    source: "graphql-eslint:docs",
    name: `${example.title} #${i + 1}`,
    valid: /^correct/i.test(example.title),
    code: example.code,
    options: encodeOptions(example.usage ?? []) as unknown[],
    parserOptions: [null, { graphQLConfig: { schema: example.code } }],
    declaredErrors: { count: null, messages: [] },
  }))

/** The schema of a seed case's "separate schema" variant (as graphql-eslint's own graphql-js rule tests use one). */
const SEPARATE_SCHEMA = "type Query {\n  seed: Boolean\n}\n"

/**
 * Seed cases: `# case: valid|invalid <name>` lines open a case. Each case runs twice: as its own schema (linting a
 * schema file that graphql-config also loads; graphql-eslint reports a fatal "Error while loading schema" where the
 * SDL is invalid) and against a separate minimal schema (the rule's own report).
 */
const fromSeeds = (id: string): Draft[] => {
  const file = join(SEEDS, `${id}.graphql`)
  if (!existsSync(file)) return []
  return readFileSync(file, "utf8")
    .split(/^# case: /m)
    .slice(1)
    .flatMap((block) => {
      const [header = "", ...lines] = block.split("\n")
      const [kind = "", ...words] = header.split(" ")
      const code = `${lines.join("\n").trim()}\n`
      const variant = (schema: string, label: string): Draft => ({
        rule: id,
        source: `aspec:seeds/${id}.graphql`,
        name: `${words.join(" ")} (${label})`,
        valid: kind === "valid",
        code,
        options: [],
        parserOptions: [null, { graphQLConfig: { schema } }],
        declaredErrors: { count: kind === "valid" ? 0 : null, messages: [] },
      })
      return [variant(code, "schema: the case"), variant(SEPARATE_SCHEMA, "schema: separate")]
    })
}

const cases: Case[] = []
for (const id of IN_SCOPE) {
  const drafts = [...(await fromTests(id)), ...fromDocs(id), ...fromSeeds(id)]
  for (const draft of drafts) {
    const done = finish(draft)
    if (done !== undefined) cases.push(done)
  }
}
const untested = IN_SCOPE.filter((id) => !cases.some((c) => c.rule === id && c.expected.length > 0))
const mismatched = cases.filter((c) => c.mismatch !== undefined)
mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(
  OUT,
  `${formatJson({ source: sourceOf("graphql-eslint"), versions: VERSIONS, cases, skipped, untested })}\n`,
)
copyFileSync(join(CHECKOUT, "../../LICENSE"), join(dirname(OUT), "LICENSE-graphql-eslint"))
console.log(
  `${cases.length} cases (${cases.filter((c) => !c.valid).length} invalid, ${snapshotChecked} checked against ` +
    `snapshots, ${mismatched.length} mismatched), ` +
    `skipped ${JSON.stringify(skipped)}, rules without a reporting case: ${untested.join(", ") || "none"}`,
)
for (const c of mismatched) console.log(`  ${c.rule} ${c.source} ${c.name}: ${c.mismatch ?? ""}`)
