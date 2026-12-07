import { AspecLintError, range, type LintResult } from "../../src/core/index.ts"
import { protoapi } from "../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import {
  always,
  brief,
  fn,
  format,
  memoryBundle,
  memoryDocument,
  nativeRule,
  ruleset,
  spectralRule,
  thenClause,
  truthy,
} from "./memory.ts"
import { lint } from "../../src/engine/lint.ts"

const SOURCE = "/api/openapi.json"

const parser = (message: string, severity: 0 | 1 = 0): LintResult => ({
  code: "parser",
  message,
  path: [],
  severity,
  source: SOURCE,
  range: range(1, 0, 1, 1),
})

describe("lint", () => {
  it("reports referenced documents' diagnostics, reference errors, then the entry's with parserOptions", async () => {
    const entry = memoryDocument(
      SOURCE,
      { a: { $ref: "pet.json" }, b: { $ref: "missing.json" } },
      {
        diagnostics: [
          parser("Duplicate key: a"),
          parser("Mapping key must be a string scalar rather than number", 1),
          parser("Unexpected token"),
          { ...parser("Build issue"), code: "protoapi-build" },
        ],
      },
    )
    const referenced = { ...parser("Duplicate key: name"), path: ["name"], source: "/api/pet.json" }
    const bundled = await memoryBundle(entry, { "/api/pet.json": { name: "pet" } }, { "/api/pet.json": [referenced] })
    const set = ruleset([], { parserOptions: { duplicateKeys: -1, incompatibleValues: 2 } })
    const results = await lint(bundled, set)
    expect(brief(results)).toEqual([
      `parser 2  Mapping key must be a string scalar rather than number @${SOURCE}`,
      `parser 0  Unexpected token @${SOURCE}`,
      `protoapi-build 0  Build issue @${SOURCE}`,
      `invalid-ref 0 b/$ref ENOENT: no such file or directory, open '/api/missing.json' @${SOURCE}`,
      "parser 0 name Duplicate key: name: name @/api/pet.json",
    ])
    const redocly = await lint(bundled, { ...set, diagnostics: "redocly" })
    expect(brief(redocly)).toEqual([
      `parser 2  Mapping key must be a string scalar rather than number @${SOURCE}`,
      `parser 0  Unexpected token @${SOURCE}`,
      `protoapi-build 0  Build issue @${SOURCE}`,
    ])
  })

  it("reports unrecognized formats with the registered names, unless unknown formats are ignored", async () => {
    const formats = [format("OpenAPI 3.x", () => false), format("AsyncAPI 2.x", () => false)]
    const entry = memoryDocument(SOURCE, { a: 1 }, { parser: "yaml" })
    const set = ruleset([spectralRule("any", "$", [thenClause(always)], { formats })], { formats })
    expect(brief(await lint(await memoryBundle(entry), set))).toEqual([
      `unrecognized-format 1  The provided document does not match any of the registered formats [OpenAPI 3.x, AsyncAPI 2.x] @${SOURCE}`,
    ])
    expect(await lint(await memoryBundle(entry), set, { ignoreUnknownFormat: true })).toEqual([])
    const sourceless = memoryDocument(null, { a: 1 })
    expect((await lint(await memoryBundle(sourceless), set))[0]).toMatchObject({
      code: "unrecognized-format",
      path: [],
    })
  })

  it("plans rules per detected format, also for scoped givens, and caches the plan", async () => {
    const yes = format("Yes", () => true)
    const no = format("No", () => false)
    const rule = spectralRule("scoped", "$.x", [thenClause(always)], {
      given: [
        { formats: [yes], expressions: ["$.a"] },
        { formats: [no], expressions: ["$.b"] },
        { formats: null, expressions: ["$.c"] },
      ],
    })
    const set = ruleset([rule, spectralRule("no-only", "$", [thenClause(always)], { formats: [no] })], {
      formats: [yes, no],
    })
    const bundled = await memoryBundle(memoryDocument(SOURCE, { a: 1, b: 2, c: 3 }))
    const first = brief(await lint(bundled, set))
    expect(first).toEqual([`scoped 1 a at a @${SOURCE}`, `scoped 1 c at c @${SOURCE}`])
    expect(brief(await lint(bundled, set))).toEqual(first)
  })

  it("applies the given targets of scoped aliases whose alias targets Spectral picks: the last one detected", async () => {
    const yes = format("Yes", () => true)
    const also = format("Also", () => true)
    const no = format("No", () => false)
    const targets = [[yes], [also, no], [no]]
    const rule = spectralRule("picked", "$.x", [thenClause(always)], {
      given: [
        { formats: null, expressions: ["$.a"], picks: [{ targets, index: 0 }] },
        { formats: null, expressions: ["$.b"], picks: [{ targets, index: 1 }] },
        { formats: null, expressions: ["$.c"], picks: [{ targets, index: 2 }] },
        { formats: [yes], expressions: ["$.d"], picks: [] },
      ],
    })
    const bundled = await memoryBundle(memoryDocument(SOURCE, { a: 1, b: 2, c: 3, d: 4 }))
    expect(brief(await lint(bundled, ruleset([rule], { formats: [yes, also, no] })))).toEqual([
      `picked 1 b at b @${SOURCE}`,
      `picked 1 d at d @${SOURCE}`,
    ])
    expect(await lint(bundled, ruleset([rule], { formats: [no] }), { ignoreUnknownFormat: true })).toEqual([])
    expect(brief(await lint(bundled, ruleset([rule], { formats: [no] })))[0]).toContain("unrecognized-format")
  })

  it("detects formats on the resolved tree when the root is a reference", async () => {
    const isApi = format("Api", (data) => typeof data === "object" && data !== null && "api" in data)
    const entry = memoryDocument(SOURCE, { $ref: "#/defs/root", defs: { root: { api: 1 } } })
    const set = ruleset([spectralRule("raw", "$", [thenClause(always)], { resolved: false, formats: [isApi] })], {
      formats: [isApi],
    })
    expect(brief(await lint(await memoryBundle(entry), set))).toEqual([`raw 1  at @${SOURCE}`])
  })

  it("applies location overrides, the deepest one winning, and runs off rules they turn on", async () => {
    const rule = spectralRule("r", ["$.a.b", "$.c", "$.d"], [thenClause(always)], { severity: -1 })
    const set = ruleset([rule], {
      locationOverrides: [
        { source: SOURCE, path: ["a"], rules: { r: 2 } },
        { source: SOURCE, path: ["a", "b"], rules: { r: 3 } },
        { source: SOURCE, path: [], rules: { r: 1, other: 0 } },
        { source: SOURCE, path: ["c"], rules: { other: 0 } },
        { source: "/other.json", path: [], rules: { r: 0 } },
        { source: SOURCE, path: ["d", "e"], rules: { r: 0 } },
        { source: SOURCE, path: ["d"], rules: { r: -1 } },
      ],
    })
    const results = await lint(await memoryBundle(memoryDocument(SOURCE, { a: { b: 1 }, c: 1, d: 1 })), set)
    expect(brief(results)).toEqual([`r 1 c at c @${SOURCE}`, `r 3 a/b at a.b @${SOURCE}`])
  })

  it("runs disabled rules only where a location override names them, with their own severity elsewhere", async () => {
    const rule = spectralRule("r", ["$.a", "$.c"], [thenClause(always)], { severity: 2, enabled: false })
    const document = memoryDocument(SOURCE, { a: 1, c: 1 })
    expect(await lint(await memoryBundle(document), ruleset([rule]))).toEqual([])
    const set = ruleset([rule], { locationOverrides: [{ source: SOURCE, path: ["a"], rules: { r: 0 } }] })
    expect(brief(await lint(await memoryBundle(document), set))).toEqual([
      `r 0 a at a @${SOURCE}`,
      `r 2 c at c @${SOURCE}`,
    ])
  })

  it("skips rules that are off and keeps documentation URLs, rule messages and descriptions", async () => {
    const set = ruleset([
      spectralRule("off", "$", [thenClause(always)], { severity: -1 }),
      spectralRule("disabled", "$", [thenClause(always)], { severity: 0, enabled: false }),
      spectralRule("doc", "$.a", [thenClause(truthy, { field: "x" })], {
        documentationUrl: "https://example.com/doc",
        message: "  {{error}} ({{path}}) #{{print('value')}}  ",
      }),
      spectralRule("described", "$.a", [thenClause(truthy, { field: "x" })], { description: "Needs x." }),
    ])
    const results = await lint(await memoryBundle(memoryDocument(SOURCE, { a: { x: 0 } })), set)
    expect(results).toEqual([
      expect.objectContaining({
        code: "described",
        message: "Needs x.",
        path: ["a", "x"],
      }),
      expect.objectContaining({
        code: "doc",
        message: "x is not truthy (#/a/x) 0",
        documentationUrl: "https://example.com/doc",
      }),
    ])
  })

  it("maps results to referenced files and uses their ranges (closest for the json parser)", async () => {
    const entry = memoryDocument(SOURCE, { a: { $ref: "pet.json#/pet" } }, { parser: "yaml" })
    const bundled = await memoryBundle(entry, { "/api/pet.json": { pet: { name: "" } } })
    const set = ruleset([spectralRule("name", "$.a", [thenClause(truthy, { field: "name" })])])
    const [result] = await lint(bundled, set)
    expect(result).toMatchObject({ path: ["pet", "name"], source: "/api/pet.json", range: range(2, 0, 2, 2) })
    const missing = ruleset([spectralRule("missing", "$.a", [thenClause(truthy, { field: "nope" })])])
    const [closest] = await lint(bundled, missing)
    expect(closest).toMatchObject({ path: ["pet"], source: "/api/pet.json", range: range(1, 0, 1, 1) })
  })

  it("gives a 0:0 range where the entry cannot locate a path (YAML does not resolve closest)", async () => {
    const entry = memoryDocument(SOURCE, { a: {} }, { parser: "yaml" })
    const set = ruleset([
      spectralRule("deep", "$.a", [thenClause(fn("f", () => [{ message: "m", path: ["a", "b"] }]))]),
    ])
    const [result] = await lint(await memoryBundle(entry), set)
    expect(result).toMatchObject({ path: ["a"], range: range(1, 0, 1, 1) })
    const unlocated = { ...entry, locate: () => undefined }
    const [zero] = await lint(await memoryBundle(unlocated), set)
    expect(zero?.range).toEqual(range(0, 0, 0, 0))
    const throwing = ruleset([spectralRule("t", "$", [thenClause(fn("t", () => Promise.reject(new Error("x"))))])])
    const [error] = await lint(await memoryBundle(unlocated), throwing)
    expect(error).toMatchObject({ code: "rule-error", range: range(0, 0, 0, 0) })
  })

  it("has no source where Spectral finds no associated item", async () => {
    const entry = memoryDocument(null, { a: { $ref: "#/b" }, b: { c: 1 } })
    const set = ruleset([spectralRule("r", "$.a.c", [thenClause(always)])])
    const results = await lint(await memoryBundle(entry), set)
    expect(results).toEqual([expect.objectContaining({ code: "r", path: ["a", "c"] })])
    expect(results[0]?.source).toBeUndefined()
  })

  it("never dereferences ProtoAPI documents", async () => {
    const data = {
      protoapi: "0.1.0",
      components: { messages: { a: { $ref: "#/components/messages/b" }, b: { x: 1 } } },
    }
    const set = ruleset([spectralRule("r", "$.components.messages.a", [thenClause(always)])], { formats: [protoapi] })
    const results = await lint(await memoryBundle(memoryDocument(SOURCE, data)), set)
    expect(brief(results)).toEqual([`r 1 components/messages/a at components.messages.a @${SOURCE}`])
  })

  it("names formats without a display name by their function name, and locates the root at 0:0 when it can", async () => {
    const unnamed = Object.assign(
      function oasLike() {
        return false
      },
      { displayName: undefined },
    ) as never
    const entry = { ...memoryDocument(SOURCE, {}), locate: () => undefined }
    const [result] = await lint(await memoryBundle(entry), ruleset([], { formats: [unnamed] }))
    expect(result).toMatchObject({ message: expect.stringContaining("[oasLike]"), range: range(0, 0, 0, 0) })
  })

  it("runs native rules without formats on an empty model, and rule errors without a source", async () => {
    const native = nativeRule("n", ["Api"], { finalize: (_state, context) => context.report({ message: "done" }) })
    const broken = spectralRule("b", "$", [
      thenClause(
        fn("t", () => {
          throw new Error("x")
        }),
      ),
    ])
    const results = await lint(await memoryBundle(memoryDocument(null, { a: 1 })), ruleset([native, broken]))
    expect(brief(results)).toEqual(["n 1  done", 'rule-error 0  Rule "b": Function "t" threw an exception: x'])
  })

  it("stops an aborted run between stages", async () => {
    const controller = new AbortController()
    const bundled = await memoryBundle(memoryDocument(SOURCE, { a: 1 }))
    const set = ruleset([spectralRule("r", "$", [thenClause(fn("abort", () => controller.abort("stop")))])])
    const error: unknown = await lint(bundled, set, { signal: controller.signal }).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(AspecLintError)
    expect(error).toMatchObject({ code: "aborted", cause: "stop" })
    const fresh = new AbortController()
    expect(await lint(bundled, ruleset([]), { signal: fresh.signal })).toEqual([])
  })
})
