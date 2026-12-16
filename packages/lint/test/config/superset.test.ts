/* oxlint-disable unicorn/no-thenable -- declarative rules name their checks `then` */
// The declarative superset of `aspec-lint.yaml` (design chapter 16 §16.4.6): `kinds`, `paths` with compact patterns and
// nested keys, `follow`, `definedAt`, `count` and scoped `unique`, linted end to end on every engine choice.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseDocument } from "../../src/parse/index.ts"
import type { LintResult } from "../../src/core/index.ts"
import { lint } from "../../src/engine/index.ts"
import { bundle } from "../../src/resolve/index.ts"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { loadRuleset } from "../../src/config/index.ts"

const dir = mkdtempSync(join(tmpdir(), "superset-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

let count = 0

/** Loads a configuration from its text (a new file per call). */
const load = async (config: string) => {
  const base = join(dir, String(count++))
  mkdirSync(base)
  const file = join(base, "aspec-lint.yaml")
  writeFileSync(file, config)
  return loadRuleset(file)
}

const ENGINES = ["auto", "tree"] as const

const lintOn = async (
  config: string,
  document: string,
  engine: (typeof ENGINES)[number] = "auto",
): Promise<string[]> => {
  const ruleset = await load(config)
  const source = join(dir, "api.yaml")
  const bundled = await bundle(parseDocument(document, source), {
    readFile: () => Promise.reject(new Error("no files")),
    parse: (text, uri) => parseDocument(text, uri),
  })
  const results: LintResult[] = await lint(bundled, ruleset.forSource(source, []), { engine })
  return results.map((r) => `${r.code} ${r.path.join("/")} ${r.message}`)
}

/** The results on every engine, which must agree. */
const lintAll = async (config: string, document: string): Promise<string[]> => {
  const [first, ...others] = await Promise.all(ENGINES.map((engine) => lintOn(config, document, engine)))
  for (const other of others) expect(other).toEqual(first)
  return first ?? []
}

const errorsOf = async (config: string): Promise<string[]> => {
  try {
    await load(config)
  } catch (error) {
    if (!(error instanceof AggregateError)) throw error
    return error.errors.map((item: { path: readonly unknown[]; message: string }) =>
      `${item.path.join("/")}: ${item.message}`.replace(/^.*?\/rules\//, ""),
    )
  }
  return []
}

const API = `openapi: 3.1.0
info: { title: t, version: "1" }
tags: [{ name: a }]
paths:
  /pets/:
    get:
      operationId: x
      tags: [a, b]
      x-a/b: 1
      responses:
        "200":
          description: ok
          content:
            application/json:
              schema: { $ref: "#/components/schemas/Pet" }
    post:
      operationId: x
      responses:
        "400": { description: bad }
        "401": { description: bad }
components:
  schemas:
    Pet:
      type: object
      properties:
        id: { type: string }
        name: { type: string, description: The name }
`

describe("path targets", () => {
  it("expands compact patterns with alternatives, prefixes and escapes", async () => {
    const config = `rules:
  trailing:
    paths:
      openapi:
        /paths/*:
          then: { field: "@key", notPattern: "/$", message: "ends with a slash" }
  methods:
    paths:
      openapi:
        /paths/*/{get,put}:
          then: { field: operationId, pattern: "^y" }
        /paths/*/po*/responses/4*:
          then: { field: description, pattern: "^good" }
        /paths/*/get/x-a~1b:
          then: { const: 2 }
`
    expect(await lintAll(config, API)).toEqual([
      "trailing paths//pets/ ends with a slash",
      'methods paths//pets//get/operationId Value "x" of "operationId" does not match "^y"',
      'methods paths//pets//get/x-a/b "x-a/b" is 1, not 2',
      'methods paths//pets//post/responses/400/description Value "bad" of "description" does not match "^good"',
      'methods paths//pets//post/responses/401/description Value "bad" of "description" does not match "^good"',
    ])
  })

  it("reads escaped names: ~1 a slash, ~0 a tilde, ~2 a literal star; braces inside a name are literal", async () => {
    const config = `rules:
  escaped:
    paths:
      openapi:
        /paths/~1pets~1{id}/get:
          then: { field: operationId, pattern: "^y" }
        /paths/~1pets~1{id}/x-a~2:
          then: { const: 2 }
        /paths/~1pets~1{id}/x-a~0*:
          then: { const: 3 }
`
    const api = `openapi: 3.1.0
info: { title: t, version: "1" }
paths:
  /pets/{id}:
    x-a*: 1
    x-a~b: 1
    x-ab: 1
    get: { operationId: x, responses: {} }
`
    expect(await lintAll(config, api)).toEqual([
      'escaped paths//pets/{id}/x-a* "x-a*" is 1, not 2',
      'escaped paths//pets/{id}/x-a~b "x-a~b" is 1, not 3',
      'escaped paths//pets/{id}/get/operationId Value "x" of "operationId" does not match "^y"',
    ])
  })

  it("nests positions, inherits the rule's checks and runs every matching position", async () => {
    const config = `rules:
  nested:
    then: { field: description, defined: true }
    paths:
      openapi:
        /paths:
          /*:
            /get/responses/*: {}
            /*/responses/400:
              when: { field: description, const: bad }
              then: { field: description, notPattern: "bad" }
`
    expect(await lintAll(config, API)).toEqual([
      'nested paths//pets//post/responses/400/description Value "bad" of "description" matches "bad"',
    ])
  })

  it("limits positions to kinds and matches any depth with **", async () => {
    const config = `rules:
  deep:
    paths:
      openapi:
        /**/properties/*:
          kinds: oas:Schema
          then: { field: description, truthy: true }
`
    expect(await lintAll(config, API)).toEqual([
      'deep components/schemas/Pet/properties/id/description "id" has no "description"',
    ])
  })

  it("follows references for follow: resolved (and resolved: true)", async () => {
    for (const follow of ["follow: resolved", "resolved: true\n    follow: resolved"]) {
      const config = `rules:
  resolved:
    ${follow}
    paths:
      openapi:
        /paths/*/*/responses/*/content/*/schema/properties/*:
          then: { field: description, truthy: true }
`
      expect(await lintAll(config, API)).toHaveLength(1)
    }
  })

  it("combines kind and path targets", async () => {
    const config = `rules:
  both:
    kinds: oas:Tag
    then: { field: description, defined: true }
    paths:
      openapi:
        /info:
          then: { field: contact, defined: true }
`
    expect(await lintAll(config, API)).toEqual([
      'both info/contact "info" has no "contact"',
      'both tags/0/description "0" has no "description"',
    ])
  })
})

describe("place assertions", () => {
  it("definedAt reports values not found at the pattern, on kind and path rules", async () => {
    const config = `rules:
  kind-tags:
    kinds: oas:Operation
    then: { field: tags, definedAt: /tags/*/name }
  path-tags:
    paths:
      openapi:
        /paths/*/*/tags/*:
          then: { definedAt: /tags/*/name, message: "tag {value} is unknown" }
`
    expect(await lintAll(config, API)).toEqual([
      'kind-tags paths//pets//get/tags/1 Value "b" is not defined in "/tags/*/name"',
      'path-tags paths//pets//get/tags/1 tag "b" is unknown',
    ])
  })

  it("count checks the number of places below the subject", async () => {
    const config = `rules:
  some-4xx:
    on: oas:Operation
    then: { count: { path: "responses/4*", min: 1 } }
  few-4xx:
    on: oas:Operation
    then: { field: responses, count: { path: "{4*,5*}", max: 1 } }
  absent:
    on: oas:Operation
    then: { field: callbacks, count: { path: "*", min: 1 } }
`
    expect(await lintAll(config, API)).toEqual([
      'absent paths//pets//get/callbacks "callbacks" has 0 places matching "*", fewer than 1',
      'some-4xx paths//pets//get "get" has 0 places matching "responses/4*", fewer than 1',
      'absent paths//pets//post/callbacks "callbacks" has 0 places matching "*", fewer than 1',
      'few-4xx paths//pets//post/responses "responses" has 2 places matching "{4*,5*}", more than 1',
    ])
  })

  it("unique takes any kind as its scope", async () => {
    const config = `rules:
  op-ids:
    on: oas:Operation
    then: { field: operationId, unique: oas:PathItem }
`
    expect(await lintAll(config, API)).toEqual([
      'op-ids paths//pets//post/operationId Value "x" of "operationId" is not unique in the enclosing "oas:PathItem"',
    ])
  })
})

describe("definition errors", () => {
  it.each([
    ["paths: { swagger: { /x: { then: { defined: true } } } }", /swagger/],
    ["on: Api\n    kinds: Api\n    then: { defined: true }", /"on" and "kinds" exclude each other/],
    ["paths: { openapi: { /x: {} } }", /a position needs "then" checks/],
    [
      'paths: { openapi: { "/x*y": { then: { defined: true } } } }',
      /invalid path pattern "\/x\*y": "\*" is allowed only/,
    ],
    ["paths: { openapi: { /a*b: { then: { defined: true } } } }", /"\*" is allowed only at the end of a name/],
    ["on: Api\n    then: { count: { path: x } }", /count/],
    ["on: Api\n    then: { not: { definedAt: /x } }", /"definedAt" is only allowed in a top-level "then" item/],
    ["on: Api\n    then: { unique: Nothing }", /unique/],
    ["on: Api\n    follow: sideways\n    then: { defined: true }", /follow/],
  ])("rejects %s", async (rule, message) => {
    expect((await errorsOf(`rules:\n  r:\n    ${rule}\n`)).join("\n")).toMatch(message)
  })
})

describe("removed members and other tools' names", () => {
  it("names the converter for a rule that writes a dialect", async () => {
    expect(
      await errorsOf("rules:\n  r:\n    dialect: spectral\n    given: $.info\n    then: { function: truthy }\n"),
    ).toContain(`r/dialect: "dialect" is not a member of a rule: convert other tools' rules with "aspec lint convert"`)
  })

  it("names the formats it knows for another tool's format name", async () => {
    expect(await errorsOf("rules:\n  r:\n    on: Api\n    formats: [aas2_6]\n    then: { defined: true }\n")).toEqual([
      expect.stringMatching(/^r\/formats\/0: unknown format "aas2_6": formats are openapi, .* "aspec lint convert"\)$/),
    ])
    expect(await errorsOf("formats: [oas3]\nrules: {}\n")).toEqual([expect.stringMatching(/unknown format "oas3"/)])
  })

  it("rejects the removed check members key, optional and the casing option separator", async () => {
    const errors = await errorsOf(
      "rules:\n  r:\n    on: Api\n    then: [{ key: true, defined: true }, { optional: true, defined: true }, { field: a, casing: { type: camel, separator: { char: '/' } } }]\n",
    )
    expect(errors.join("\n")).toMatch(/unknown member "key"/)
    expect(errors.join("\n")).toMatch(/unknown member "optional"/)
    expect(errors.join("\n")).toMatch(/unknown member "separator"/)
  })
})
