// GraphAPI parity on the GraphQL corpus (stage T6; the corpus and graphql-eslint's results are TG-prep's,
// `graphql-parity/fixtures/corpus/`): the seven public schemas linted through gqlapi with two rules on canonical kinds
// give graphql-eslint 4.4.2's `require-description` results (`types`, `rootField`) by line. Known difference: the root
// operation types (`type Query`, `type Mutation`, …) are not `Type`s on the GraphAPI tree (their fields are its
// operations, §16.6.7), so a missing description of the root type itself is not reported; graphql-eslint's `rootField`
// selector joins the root type names with "," inside a regular expression group (`/^(Query,Mutation)$/`), so it checks
// root fields only in a schema with one root type, while the rule on `Operation` checks them in every schema. The schemas are read from
// the test corpus (`FAST_LINT_TEST_CORPUS`, default `fast-linter-test-corpus` next to the monorepo); without it the
// suite is skipped.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { createLinter } from "../../src/linter/index.ts"

const ROOT = resolve(import.meta.dirname, "../..")
const CORPUS = process.env["FAST_LINT_TEST_CORPUS"] ?? resolve(ROOT, "../../../fast-linter-test-corpus")
const ORACLE = join(ROOT, "test/graphql-parity/fixtures/corpus")

/** The corpus schemas (`SOURCES.tsv` of the test corpus) by oracle name. */
const SCHEMAS: Readonly<Record<string, string>> = {
  "graphql-github": "graphql-github/schema.graphql",
  "graphql-shopify-hydrogen":
    "graphql-shopify-hydrogen/packages/hydrogen/src/graphql/generated/storefront.schema.graphql",
  "graphql-linear": "graphql-linear/packages/sdk/src/schema.graphql",
  "graphql-artsy-metaphysics": "graphql-artsy-metaphysics/_schemaV2.graphql",
  "graphql-swapi": "graphql-swapi/schema.graphql",
  "graphql-saleor": "graphql-saleor/saleor/graphql/schema.graphql",
  "graphql-relay": "graphql-relay/packages/relay-test-utils-internal/testschema.graphql",
}

const RULES = `rules:
  type-described:
    on: Type
    then: { property: description, truthy: true }
  operation-described:
    on: Operation
    then: { property: description, truthy: true }
`

/** graphql-eslint's messages of the two checks: a named type, and a root field. */
const TYPE = /^Description is required for (?:type|input|enum|union|interface|scalar) "/
const ROOT_FIELD = /^Description is required for field "[^"]*" in type "/

const available = existsSync(CORPUS) && Object.values(SCHEMAS).every((file) => existsSync(join(CORPUS, file)))

const dir = mkdtempSync(join(tmpdir(), "aspec-lint-graphapi-"))
const config = join(dir, "aspec-lint.yaml")
writeFileSync(config, RULES)
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** The oracle's lines of a check, sorted. */
const oracleLines = (name: string, message: RegExp): number[] =>
  readFileSync(join(ORACLE, `${name}.tsv`), "utf8")
    .split("\n")
    .slice(1)
    .map((line) => line.split("\t"))
    .filter((cells) => cells[0] === "require-description" && message.test(cells[5] ?? ""))
    .map((cells) => Number(cells[1]))
    .sort((a, b) => a - b)

/** The 1-based line of each root operation type definition (`type Query {`). */
const rootTypeLines = (text: string): number[] =>
  text.split("\n").flatMap((line, i) => (/^type (?:Query|Mutation|Subscription|Root)\b/.test(line) ? [i + 1] : []))

describe.skipIf(!available)("GraphAPI on the GraphQL corpus against graphql-eslint 4.4.2", () => {
  const linter = createLinter({ ruleset: config, discover: false })

  it.each(Object.entries(SCHEMAS))("%s: descriptions of types and root fields by line", async (name, file) => {
    const path = join(CORPUS, file)
    const results = await linter.lint(path)
    const linesOf = (code: string): number[] =>
      results
        .filter((result) => result.code === code)
        .map((result) => result.range.start.line + 1)
        .sort((a, b) => a - b)
    expect(results.filter((result) => result.severity === 0)).toEqual([])
    const roots = new Set(rootTypeLines(readFileSync(path, "utf8")))
    const types = oracleLines(name, TYPE).filter((line) => !roots.has(line))
    expect(linesOf("type-described")).toEqual(types)
    // graphql-eslint checks root fields only with a single root type (see above)
    if (roots.size === 1) expect(linesOf("operation-described")).toEqual(oracleLines(name, ROOT_FIELD))
    else expect(oracleLines(name, ROOT_FIELD)).toEqual([])
  })
})
