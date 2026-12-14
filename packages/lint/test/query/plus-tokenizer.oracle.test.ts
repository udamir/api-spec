// `toPathArray` against jsonpath-plus 10.4.0's own `JSONPath.toPathArray` (the copy nimma loads for Spectral): every
// `$…` string of the rules, the test fixtures and the third-party test corpus (FAST_LINT_TEST_CORPUS, when present),
// edge cases, and generated expressions. Steps must be equal, and so must throwing.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { toPathArray } from "../../src/query/plus.ts"
import { RUNS } from "../support/lodash-oracle.ts"

const require = createRequire(import.meta.url)
const nimmaRequire = createRequire(createRequire(require.resolve("@stoplight/spectral-core")).resolve("nimma/legacy"))
const jsonPathPlus = nimmaRequire("jsonpath-plus/package.json") as { readonly version: string }
const { JSONPath } = nimmaRequire("jsonpath-plus") as { JSONPath: { toPathArray(expr: string): unknown[] } }

const PACKAGE = join(import.meta.dirname, "../..")
const TEST_CORPUS = process.env["FAST_LINT_TEST_CORPUS"] ?? join(PACKAGE, "../../../fast-linter-test-corpus")

const STRING = /(["'`])(\$(?:(?!\1)[^\n\\]|\\.)*)\1/gu
const YAML_GIVEN = /^\s*(?:-\s*)?(?:given:\s*)?(?:-\s+)?(\$[^\n#]*?)\s*$/gmu

/** Every `$…` string literal of the files below `dir`, and the plain `$…` YAML scalars. */
const collect = (dir: string, into: Set<string>): void => {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".git") continue
    const path = join(dir, name)
    let isDirectory: boolean
    try {
      isDirectory = statSync(path).isDirectory()
    } catch {
      continue // a dangling link
    }
    if (isDirectory) collect(path, into)
    else if (/\.(?:ya?ml|json|[cm]?[jt]s)$/u.test(name)) {
      const text = readFileSync(path, "utf8")
      for (const match of text.matchAll(STRING)) into.add(String(match[2]).replace(/\\(.)/gu, "$1"))
      if (/\.ya?ml$/u.test(name)) for (const match of text.matchAll(YAML_GIVEN)) into.add(String(match[1]))
    }
  }
}

const outcome = (tokenize: (expr: string) => unknown[], expr: string): unknown => {
  try {
    return tokenize(expr)
  } catch {
    return "throws"
  }
}

const agrees = (expr: string): void => {
  expect(outcome(toPathArray, expr), JSON.stringify(expr)).toEqual(outcome((e) => JSONPath.toPathArray(e), expr))
}

const EDGES = [
  "",
  ".",
  "..",
  "...",
  "$....a",
  "$.....a",
  "$[a,'b'].c^^.d~",
  "$.a~.b",
  "a~~.b",
  "$.^.^.^",
  "$^^^",
  "$^...^",
  "$....^a",
  "$[^]",
  "$[~]",
  "$['a.b~c'].",
  "$['a~b']x",
  "$['a^b']",
  "$['a;b']",
  '$["a\'b"]',
  '$["a"~b"]',
  "$['a]b']",
  "$['a[b.c']",
  "$.'a.b'",
  '$."a.b"',
  "a'.'b",
  "a''",
  "a'']",
  "$['a'].c.d]",
  "$.c.d]['a']",
  "$[?(@.a)]x)]",
  "$[?(@.a)]x]",
  "[?(a)])]",
  "[?(a)]😀]",
  "[?(a\nb)]",
  "$['?(@.a.b)']",
  "$'(@.a.b)'",
  "$..?(@.a.b)",
  "$[?(@.a)].x#0y#1",
  "$[?(@.a)].#00",
  "$.a#0",
  "$['%@%']",
  "$['%%@@%%']",
  "$['~@.']",
  "%%@@%%@%",
  ":[0])%@]%%@@%%",
  "%@]%",
  "a@string()b",
  "$[?(@object() && @.enum)]",
  "a@string()@number()",
  "a@nonfinite()b",
  "$.`a.b`",
  "constructor",
  "__proto__",
  "toString",
  "hasOwnProperty",
]

/** The JSONPath alphabet and some longer pieces: separators, quotes, filters, markers, value types, unicode. */
const UNITS = `$ @ . .. [ ] ' " \` ~ ^ * ? ( ) , : ; # % 0 1 -1 a b x-ms-paths /health é 😀 = && %@% %%@@%% #0
  [?( )] [( [' '] [" "] [*] [0] [1:2] @.a $. '?( )' ^. .~ ]] @string() @other() @null() @array() @object() @property
  @parent`
  .split(/\s+/u)
  .concat([" ", "\n", "\ud800"])
const expression = fc.oneof(
  fc.array(fc.constantFrom(...UNITS), { maxLength: 14 }).map((units) => units.join("")),
  fc.string({ unit: fc.constantFrom("$", ".", "[", "]", "'", '"', "~", "^", "?", "(", ")", "a"), maxLength: 12 }),
  fc.string({ unit: "binary", maxLength: 10 }),
)

describe("toPathArray against jsonpath-plus' JSONPath.toPathArray", () => {
  it("on jsonpath-plus 10.4.0", () => {
    expect(jsonPathPlus.version).toBe("10.4.0")
  })

  it("on every $ string of the rules, the fixtures and the test corpus", () => {
    const found = new Set<string>()
    collect(join(PACKAGE, "src/rules"), found)
    collect(join(PACKAGE, "test"), found)
    if (existsSync(TEST_CORPUS)) collect(TEST_CORPUS, found)
    expect(found.size).toBeGreaterThan(200)
    for (const expr of found) agrees(expr)
  })

  it("on edge cases", () => {
    for (const expr of EDGES) agrees(expr)
  })

  it("on generated expressions", () => {
    fc.assert(
      fc.property(expression, (expr) => agrees(expr)),
      { numRuns: RUNS, seed: 20261213 },
    )
  })

  it("hands out copies of its cached steps", () => {
    const first = toPathArray("$.copies[0]")
    first.push("x")
    expect(toPathArray("$.copies[0]")).toEqual(["$", "copies", "0"])
  })
})
