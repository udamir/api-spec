// The result cache through `createLinter({ cache })`: hits, misses and invalidation for every input of the key. A hit
// is detected by rewriting every stored entry's results to a marker (with a valid digest): a run that returns the
// marker was answered from the cache.

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { asLoaded } from "../../src/linter/builtin.ts"
import { sha256 } from "../../src/linter/fingerprint.ts"
import { createLinter, lint } from "../../src/linter/lint.ts"
import { resultsDirectory } from "../../src/linter/result-cache.ts"
import type { LintOptions, Result } from "../../src/linter/types.ts"

const API = `openapi: 3.0.3
info:
  title: Pets
  version: "1"
  description: ""
paths:
  /pets:
    get:
      responses:
        "200":
          description: ok
          content:
            application/json:
              schema:
                $ref: "./schemas/pet.yaml"
        "404":
          description: missing
          content:
            application/json:
              schema:
                $ref: "./schemas/later.yaml"
`

const PET = 'type: object\ndescription: ""\n'

const RULES = `rules:
  no-empty-description:
    on: [Type, Api]
    severity: error
    then: { property: description, minLength: 1 }
`

const CODE_RULES = `functions: [check]
rules:
  checked:
    given: "$.info"
    severity: warn
    then:
      function: check
`

const MARK: Result = {
  code: "cached",
  message: "from the cache",
  path: [],
  severity: 3,
  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
  pointer: "",
}

let base = ""
let cache = ""
let server: Server | undefined
let origin = ""

const write = (files: Record<string, string>): void => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(base, name)), { recursive: true })
    writeFileSync(join(base, name), text)
  }
}

/** Rewrites every entry's results to the marker. */
const mark = (): void => {
  const directory = resultsDirectory(cache)
  for (const name of readdirSync(directory)) {
    const file = join(directory, name)
    const text = readFileSync(file, "utf8")
    const header = JSON.parse(text.slice(0, text.indexOf("\n"))) as { body: string }
    const body = JSON.stringify({ results: [MARK], rules: [] })
    writeFileSync(file, `${JSON.stringify({ ...header, body: sha256(body) })}\n${body}`)
  }
}

const entries = (): string[] => {
  try {
    return readdirSync(resultsDirectory(cache))
  } catch {
    return []
  }
}

const cached = (options: LintOptions = {}) =>
  createLinter({ cwd: base, cache, ruleset: "native/aspec-lint.yaml", ...options })

const isHit = (results: readonly Result[]): boolean => results[0]?.code === "cached"

beforeAll(async () => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-results-")))
  cache = join(base, ".cache")
  write({
    "api/openapi.yaml": API,
    "api/schemas/pet.yaml": PET,
    "native/aspec-lint.yaml": RULES,
    "code/rules.yaml": CODE_RULES,
    "code/functions/check.js": "export default (info) => (info.title ? [] : [{ message: 'no title' }])\n",
    "remote.yaml": "",
    "proto/shop/v1/shop.proto": 'syntax = "proto3";\npackage shop.v1;\nmessage Item { string itemName = 1; }\n',
  })
  server = createServer((_request, response) => response.end(PET))
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve))
  origin = `127.0.0.1:${String((server.address() as AddressInfo).port)}`
})

afterAll(() => {
  server?.close()
  rmSync(base, { recursive: true, force: true })
})

describe("result cache", () => {
  it("answers an unchanged document from the cache, with the results and rules of a fresh run", async () => {
    const fresh = createLinter({ cwd: base, ruleset: "native/aspec-lint.yaml" })
    const expected = await fresh.lint("api/openapi.yaml")
    expect(expected.map((result) => result.code)).toContain("unresolved-reference")
    const first = cached()
    expect(await first.lint("api/openapi.yaml")).toStrictEqual(expected)
    expect(entries()).toHaveLength(1)
    const second = cached()
    expect(await second.lint({ file: join(base, "api/openapi.yaml") })).toStrictEqual(expected)
    expect(second.rules()).toStrictEqual(fresh.rules())
    mark()
    expect(isHit(await cached().lint("api/openapi.yaml"))).toBe(true)
  })

  it("lints again when the document, a bundled file or a missing reference target changes", async () => {
    const linter = cached()
    await linter.lint("api/openapi.yaml")
    mark()
    write({ "api/openapi.yaml": API.replace("title: Pets", "title: Dogs") })
    expect(isHit(await linter.lint("api/openapi.yaml"))).toBe(false)
    mark()
    write({ "api/schemas/pet.yaml": 'type: object\ndescription: "a pet"\n' })
    const bundled = await linter.lint("api/openapi.yaml")
    expect(isHit(bundled)).toBe(false)
    expect(bundled.some((result) => result.source?.endsWith("pet.yaml") === true)).toBe(false)
    mark()
    write({ "api/schemas/later.yaml": "type: string\n" })
    const appeared = await linter.lint("api/openapi.yaml")
    expect(isHit(appeared)).toBe(false)
    expect(appeared.map((result) => result.code)).not.toContain("unresolved-reference")
    rmSync(join(base, "api/schemas/later.yaml"))
    write({ "api/openapi.yaml": API, "api/schemas/pet.yaml": PET })
  })

  it("lints again when the ruleset, a custom function or the options change", async () => {
    await cached().lint("api/openapi.yaml")
    mark()
    expect(isHit(await cached().lint("api/openapi.yaml"))).toBe(true)
    write({ "native/aspec-lint.yaml": RULES.replace("severity: error", "severity: warn") })
    expect(isHit(await cached().lint("api/openapi.yaml"))).toBe(false)
    write({ "native/aspec-lint.yaml": RULES })
    expect(isHit(await cached({ references: "ignore" }).lint("api/openapi.yaml"))).toBe(false)
    expect(isHit(await cached({ ignoreUnknownFormat: true }).lint("api/openapi.yaml"))).toBe(false)
    const code = { ruleset: "code/rules.yaml" }
    expect((await cached(code).lint("api/openapi.yaml")).map((result) => result.code)).toEqual(["invalid-ref"])
    mark()
    expect(isHit(await cached(code).lint("api/openapi.yaml"))).toBe(true)
    write({ "code/functions/check.js": "export default () => []\n// edited\n" })
    expect(isHit(await cached(code).lint("api/openapi.yaml"))).toBe(false)
  })

  it("keeps the rules of the built-in ruleset a cached document used", async () => {
    const options = { cwd: base, cache, discover: false }
    const fresh = createLinter({ cwd: base, discover: false })
    const expected = await fresh.lint("api/openapi.yaml")
    await createLinter(options).lint("api/openapi.yaml")
    const hit = createLinter(options)
    expect(await hit.lint("api/openapi.yaml")).toStrictEqual(expected)
    expect(hit.rules()).toStrictEqual(fresh.rules())
    expect(hit.rules().length).toBeGreaterThan(50)
  })

  it("caches neither text, protobuf modules, compiled rulesets nor remote references", async () => {
    rmSync(cache, { recursive: true, force: true })
    await cached().lint({ text: API, source: join(base, "api/openapi.yaml") })
    await cached().lint("proto")
    await cached().lint("proto/shop/v1/shop.proto")
    const ruleset = await createLinter({ cwd: base, ruleset: "native/aspec-lint.yaml" }).ruleset()
    await cached(ruleset === undefined ? {} : { ruleset: asLoaded(ruleset.ruleset) }).lint("api/openapi.yaml")
    expect(entries()).toEqual([])
    write({
      "remote.yaml": `openapi: 3.0.3\ninfo:\n  title: t\n  version: "1"\ncomponents:\n  schemas:\n    Pet:\n      $ref: "http://${origin}/pet.yaml"\n`,
    })
    const remote = await cached({ allowRemote: [origin] }).lint("remote.yaml")
    expect(remote.map((result) => result.code)).toContain("no-empty-description")
    expect(entries()).toEqual([])
  })

  it("resolves the cache directory and documents against the working directory by default", async () => {
    const file = join(base, "api/openapi.yaml")
    const linter = createLinter({ cache, ruleset: join(base, "native/aspec-lint.yaml") })
    expect(await linter.lint(file)).toStrictEqual(
      await createLinter({ ruleset: join(base, "native/aspec-lint.yaml") }).lint(file),
    )
  })

  it("reports unreadable documents as a run without the cache does", async () => {
    await expect(cached().lint("none.yaml")).rejects.toMatchObject({ code: "document-unreadable" })
    await expect(lint("none.yaml", { cwd: base, ruleset: "native/aspec-lint.yaml" })).rejects.toMatchObject({
      code: "document-unreadable",
    })
  })
})
