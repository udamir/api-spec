// GraphQL parity with graphql-eslint (stage TG, design 16 §16.6.7). The data checks run now: the converted rule tests
// (`fixtures/rule-tests.json`), the corpus oracle results (`fixtures/corpus/`) and the rule inventory (`rules.json`)
// agree with each other and with the pinned oracle. The parity suites are pending until TG lands (GraphAPI input on
// the tree engine from T6, the graphql-eslint schema rules in the catalog): `aspecLint` then returns aspec lint's
// problems for a case, and both suites compare them with graphql-eslint's as multisets of (rule, message, line,
// column, end), with `fixtures/known-differences.json` listing the accepted differences.

import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import type { CorpusSummary, Inventory, LintInput, Problem, RuleTests } from "../src/index.ts"

const PARITY = join(import.meta.dirname, "..")
const FIXTURES = join(PARITY, "fixtures")
const CORPUS =
  process.env["FAST_LINT_TEST_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/fast-linter-test-corpus"

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"))

const tests = readJson(join(FIXTURES, "rule-tests.json")) as RuleTests
const inventory = readJson(join(PARITY, "rules.json")) as Inventory
const summary = readJson(join(FIXTURES, "corpus/summary.json")) as CorpusSummary
const known = readJson(join(FIXTURES, "known-differences.json")) as Record<string, string>
const inScope = inventory.rules.filter((r) => r.inScope).map((r) => r.id)

/** The problems of a corpus file as the oracle recorded them (`corpus/<name>.tsv`). */
const corpusProblems = (name: string): Problem[] =>
  readFileSync(join(FIXTURES, "corpus", `${name}.tsv`), "utf8")
    .trimEnd()
    .split("\n")
    .slice(1)
    .filter((line) => line !== "")
    .map((line) => {
      const [rule = "", l = "", c = "", el = "", ec = "", message = ""] = line.split("\t")
      return {
        rule,
        message,
        line: Number(l),
        column: Number(c),
        ...(el === "" ? {} : { endLine: Number(el) }),
        ...(ec === "" ? {} : { endColumn: Number(ec) }),
      }
    })

/** A problem as a comparable key; the end position only where both sides give one. */
const key = (p: Problem, withEnd: boolean): string =>
  [p.rule, p.message.replace(/\s+/g, " "), p.line, p.column, ...(withEnd ? [p.endLine, p.endColumn] : [])].join("\t")

const multiset = (problems: readonly Problem[], withEnd: boolean): string[] =>
  problems.map((p) => key(p, withEnd)).sort()

type AspecLint = (input: LintInput) => Promise<Problem[]>

/** aspec lint on GraphQL SDL; undefined until TG (the parity suites are pending until then). */
const aspecLint = (): AspecLint | undefined => undefined

describe("graphql-eslint parity data", () => {
  it("pins one oracle: package.json, the inventory, the rule tests and the corpus results agree", () => {
    const pkg = readJson(join(PARITY, "package.json")) as { devDependencies: Record<string, string> }
    for (const versions of [inventory.versions, tests.versions, summary.versions])
      expect(versions).toEqual({
        "@graphql-eslint/eslint-plugin": pkg.devDependencies["@graphql-eslint/eslint-plugin"],
        eslint: pkg.devDependencies["eslint"],
        graphql: pkg.devDependencies["graphql"],
      })
  })

  it("covers the 33 schema rules: each has a case where graphql-eslint reports it", () => {
    expect(inScope).toHaveLength(33)
    expect(tests.untested).toEqual([])
    for (const id of inScope)
      expect(tests.cases.some((c) => c.rule === id && c.expected.some((p) => p.rule === id))).toBe(true)
  })

  it("keeps the converted cases consistent with their tests and in scope", () => {
    for (const c of tests.cases) {
      expect(c.mismatch, `${c.source} ${c.name}`).toBeUndefined()
      expect(inScope).toContain(c.rule)
      for (const p of c.expected) expect(["fatal", c.rule]).toContain(p.rule)
    }
  })

  it("records each corpus file's problems, presets' rules only", () => {
    const presetRules = new Set(Object.keys(summary.rules))
    for (const file of summary.files) {
      const problems = corpusProblems(file.name)
      expect(problems).toHaveLength(file.problems)
      const byRule: Record<string, number> = {}
      for (const p of problems) byRule[p.rule] = (byRule[p.rule] ?? 0) + 1
      expect(byRule).toEqual(file.byRule)
      for (const rule of Object.keys(byRule)) expect(presetRules.has(rule)).toBe(true)
    }
  })
})

const lint = aspecLint()

describe.skipIf(lint === undefined)("graphql-eslint rule tests on aspec lint (pending TG)", () => {
  for (const id of inScope)
    describe(id, () => {
      for (const c of tests.cases.filter((t) => t.rule === id))
        it(`${c.source} ${c.name}`, async () => {
          const knownDifference = known[`${c.source}#${c.name}`]
          const actual = await (lint as AspecLint)({
            code: c.code,
            rules: { [c.rule]: c.options },
            parserOptions: c.parserOptions,
            ...(c.filename === undefined ? {} : { filename: c.filename }),
            ...(c.files === undefined ? {} : { files: c.files }),
          })
          const withEnd = c.expected.every((p) => p.endLine !== undefined)
          if (knownDifference === undefined) expect(multiset(actual, withEnd)).toEqual(multiset(c.expected, withEnd))
          else expect(multiset(actual, withEnd)).not.toEqual(multiset(c.expected, withEnd))
        })
    })
})

describe.skipIf(lint === undefined || !existsSync(CORPUS))(
  "graphql-eslint oracle differential on the GraphQL corpus (pending TG)",
  () => {
    for (const file of summary.files)
      it(file.name, async () => {
        const code = readFileSync(join(CORPUS, file.name, file.path), "utf8")
        const actual = await (lint as AspecLint)({
          code,
          rules: summary.rules,
          parserOptions: [{ graphQLConfig: { schema: "<root>/schema.graphql" } }],
          filename: "schema.graphql",
          files: { "schema.graphql": code },
        })
        const expected = corpusProblems(file.name).filter((p) => known[`${file.name}#${key(p, false)}`] === undefined)
        expect(multiset(actual, false)).toEqual(multiset(expected, false))
      })
  },
)
