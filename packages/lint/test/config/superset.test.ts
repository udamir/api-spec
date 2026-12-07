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
import { loadRuleset, migrateWithRules } from "../../src/config/index.ts"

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
    parse: (text, uri) => parseDocument(text, uri, { referenced: true }),
  })
  const results: LintResult[] = await lint(bundled, ruleset.forSource(source, []), { engine })
  return results.map((r) => `${r.code} ${r.path.join("/")} ${r.message}`)
}

/** The results on the default engine. */
const lintWith = (config: string, document: string): Promise<string[]> => lintOn(config, document)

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
      'methods paths//pets//get/operationId "x" must match the pattern "^y"',
      "methods paths//pets//get/x-a/b 1 must be equal to 2",
      'methods paths//pets//post/responses/400/description "bad" must match the pattern "^good"',
      'methods paths//pets//post/responses/401/description "bad" must match the pattern "^good"',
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
      "escaped paths//pets/{id}/x-a* 1 must be equal to 2",
      "escaped paths//pets/{id}/x-a~b 1 must be equal to 3",
      'escaped paths//pets/{id}/get/operationId "x" must match the pattern "^y"',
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
      'nested paths//pets//post/responses/400/description "bad" must not match the pattern "bad"',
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
      'deep components/schemas/Pet/properties/id "id.description" property must be truthy',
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
      'both info "info.contact" property must be defined',
      'both tags/0 "[0].description" property must be defined',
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
          then: { definedAt: /tags/*/name, message: "tag {{value}} is unknown" }
`
    expect(await lintAll(config, API)).toEqual([
      'kind-tags paths//pets//get/tags/1 "b" is not defined at /tags/*/name',
      "path-tags paths//pets//get/tags/1 tag b is unknown",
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
      'absent paths//pets//get "get.callbacks" property must have at least 1 place matching "*"',
      'some-4xx paths//pets//get "get" property must have at least 1 place matching "responses/4*"',
      'absent paths//pets//post "post.callbacks" property must have at least 1 place matching "*"',
      'few-4xx paths//pets//post/responses "responses" property must have at most 1 place matching "{4*,5*}"',
    ])
  })

  it("unique takes any kind as its scope", async () => {
    const config = `rules:
  op-ids:
    on: oas:Operation
    then: { field: operationId, unique: oas:PathItem }
`
    expect(await lintAll(config, API)).toEqual([
      'op-ids paths//pets//post/operationId "x" must be unique in the oas:PathItem (also at #/paths/~1pets~1/get/operationId)',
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

describe("dialects", () => {
  it("reads Spectral's fields and absent values with dialect: spectral", async () => {
    const config = `rules:
  spectral-fields:
    dialect: spectral
    paths:
      openapi:
        /info:
          then: [{ field: $.title, truthy: true }, { field: "@key", pattern: "^[a-z]" }, { field: x-missing, schema: { type: string } }]
        /paths/*:
          then: { field: description, truthy: true }
`
    // a path item written as a string is the subject itself (truthy); a missing member is reported at its parent
    expect(await lintAll(config, API.replace("  /pets/:\n", "  /pets/: oops\n  /other:\n"))).toEqual([
      'spectral-fields info "info.x-missing" property must exist',
      'spectral-fields paths//other "/other.description" property must be truthy',
    ])
  })

  it("compiles dialect: redocly rules with Redocly's dialect, and rejects invalid ones", async () => {
    const config = `rules:
  rule/tag-description:
    dialect: redocly
    versions: [oas3_1]
    subject: { type: Tag, property: description }
    assertions: { defined: true }
    where: [{ subject: { type: Root }, assertions: { defined: true } }]
  rule/off:
    dialect: redocly
    subject: { type: Tag }
    severity: off
    assertions: { defined: true }
`
    const results = await lintWith(config, API)
    expect(results.some((line) => line.startsWith("rule/tag-description tags/0"))).toBe(true)
    expect(results.some((line) => line.startsWith("rule/off"))).toBe(false)
    expect(
      (await errorsOf("rules:\n  rule/x:\n    dialect: redocly\n    subject: {}\n    assertions: {}\n")).join("\n"),
    ).toMatch(/type/)
  })

  it("rejects another dialect and Spectral-dialect checks of canonical properties", async () => {
    expect(
      (
        await errorsOf(
          "rules:\n  r:\n    dialect: spectral\n    on: Api\n    then: { property: name, defined: true }\n",
        )
      ).join("\n"),
    ).toMatch(/"property" is not part of the Spectral dialect/)
  })
})

describe("formats of a native layer beside imports", () => {
  const spectral =
    "rules:\n  imported:\n    given: $.info\n    then: { field: title, function: truthy }\n    formats: [oas3]\n"
  const plain = "a: 1\n"

  /** The `unrecognized-format` message of a document of no format. */
  const unrecognized = async (config: string): Promise<string | undefined> => {
    const base = join(dir, String(count++))
    mkdirSync(base)
    writeFileSync(join(base, ".spectral.yaml"), spectral)
    writeFileSync(join(base, "aspec-lint.yaml"), config)
    const ruleset = await loadRuleset(join(base, "aspec-lint.yaml"))
    const source = join(base, "plain.yaml")
    const bundled = await bundle(parseDocument(plain, source), {
      readFile: () => Promise.reject(new Error("no files")),
      parse: (text, uri) => parseDocument(text, uri, { referenced: true }),
    })
    return (await lint(bundled, ruleset.forSource(source, []))).find((r) => r.code === "unrecognized-format")?.message
  }

  it("registers only its rules' formats when every rule is declarative with formats", async () => {
    const withFormats = await unrecognized(
      "import: [.spectral.yaml]\nrules:\n  mine:\n    formats: [oas3]\n    on: Api\n    then: { property: name, defined: true }\n",
    )
    expect(withFormats).toBe("The provided document does not match any of the registered formats [OpenAPI 3.x]")
    const without = await unrecognized(
      "import: [.spectral.yaml]\nrules:\n  mine:\n    on: Api\n    then: { property: name, defined: true }\n",
    )
    expect(without).toMatch(/AsyncAPI/)
    const extended = await unrecognized("import: [.spectral.yaml]\nextends: [spectral:oas]\n")
    expect(extended).toMatch(/OpenAPI/)
    const setting = await unrecognized(
      "import: [.spectral.yaml]\nrules:\n  info-contact: { severity: error, options: {} }\n",
    )
    expect(setting).toMatch(/OpenAPI/)
  })
})

describe("migration with rules", () => {
  it("has no IR rules, catalog or per-document settings for an ESLint configuration", async () => {
    const base = join(dir, String(count++))
    mkdirSync(base)
    writeFileSync(
      join(base, ".eslintrc.json"),
      JSON.stringify({ rules: { "@graphql-eslint/require-description": "error" } }),
    )
    const migrated = await migrateWithRules({ cwd: base, files: [".eslintrc.json"] })
    expect([migrated.rules.size, migrated.catalog.length, migrated.scoped(".eslintrc.json", "x")]).toEqual([
      0,
      0,
      false,
    ])
  })
})
