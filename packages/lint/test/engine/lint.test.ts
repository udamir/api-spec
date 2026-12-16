import { AspecLintError, range, type LintResult } from "../../src/core/index.ts"
import { protoapi } from "../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { brief, format, memoryBundle, memoryDocument, nativeRule, reportAt, ruleset } from "./memory.ts"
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
          parser('Duplicate key "a": a key may appear once in a mapping, the last value is used'),
          parser("Invalid YAML: an unknown tag", 1),
          parser("Unexpected token"),
          { ...parser("Build issue"), code: "protoapi-build" },
        ],
      },
    )
    const referenced = { ...parser("Unexpected token"), path: ["name"], source: "/api/pet.json" }
    const bundled = await memoryBundle(entry, { "/api/pet.json": { name: "pet" } }, { "/api/pet.json": [referenced] })
    const set = ruleset([], { parserOptions: { duplicateKeys: -1 } })
    const results = await lint(bundled, set)
    expect(brief(results)).toEqual([
      `parser 1  Invalid YAML: an unknown tag @${SOURCE}`,
      `parser 0  Unexpected token @${SOURCE}`,
      `protoapi-build 0  Build issue @${SOURCE}`,
      `unresolved-reference 0 b/$ref Reference "missing.json" cannot be resolved: ENOENT: no such file or directory, open '/api/missing.json' @${SOURCE}`,
      "parser 0 name Unexpected token @/api/pet.json",
    ])
  })

  it("reports unrecognized formats with the registered names, unless unknown formats are ignored", async () => {
    const formats = [format("OpenAPI 3.x", () => false), format("AsyncAPI 2.x", () => false)]
    const entry = memoryDocument(SOURCE, { a: 1 })
    const set = ruleset([reportAt("any", [[]], { formats })], { formats })
    expect(brief(await lint(await memoryBundle(entry), set))).toEqual([
      `unrecognized-format 1  The document's format is none the rules apply to (OpenAPI 3.x, AsyncAPI 2.x) @${SOURCE}`,
    ])
    expect(await lint(await memoryBundle(entry), set, { ignoreUnknownFormat: true })).toEqual([])
    const sourceless = memoryDocument(null, { a: 1 })
    expect((await lint(await memoryBundle(sourceless), set))[0]).toMatchObject({
      code: "unrecognized-format",
      path: [],
    })
  })

  it("plans rules per detected format and caches the plan", async () => {
    const yes = format("Yes", () => true)
    const no = format("No", () => false)
    const set = ruleset(
      [reportAt("yes", [["a"]], { formats: [yes] }), reportAt("no-only", [["b"]], { formats: [no] })],
      {
        formats: [yes, no],
      },
    )
    const bundled = await memoryBundle(memoryDocument(SOURCE, { a: 1, b: 2 }))
    const first = brief(await lint(bundled, set))
    expect(first).toEqual([`yes 1 a at a @${SOURCE}`])
    expect(brief(await lint(bundled, set))).toEqual(first)
    expect(
      await lint(bundled, ruleset([reportAt("no", [[]], { formats: [no] })], { formats: [no] }), {
        ignoreUnknownFormat: true,
      }),
    ).toEqual([])
  })

  it("detects formats on the resolved tree when the root is a reference", async () => {
    const isApi = format("Api", (data) => typeof data === "object" && data !== null && "api" in data)
    const entry = memoryDocument(SOURCE, { $ref: "#/defs/root", defs: { root: { api: 1 } } })
    const set = ruleset([reportAt("raw", [[]], { formats: [isApi] })], { formats: [isApi] })
    expect(brief(await lint(await memoryBundle(entry), set))).toEqual([`raw 1  at  @${SOURCE}`])
  })

  it("applies location overrides, the deepest one winning, and runs off rules they turn on", async () => {
    const rule = reportAt("r", [["a", "b"], ["c"], ["d"]], { severity: -1 })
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

  it("runs disabled rules only where a location override turns them on", async () => {
    const rule = reportAt("r", [["a"], ["c"]], { severity: 2, enabled: false })
    const document = memoryDocument(SOURCE, { a: 1, c: 1 })
    expect(await lint(await memoryBundle(document), ruleset([rule]))).toEqual([])
    const set = ruleset([rule], { locationOverrides: [{ source: SOURCE, path: ["a"], rules: { r: 0 } }] })
    expect(brief(await lint(await memoryBundle(document), set))).toEqual([`r 0 a at a @${SOURCE}`])
  })

  it("skips rules that are off and keeps documentation URLs and rule message templates", async () => {
    const set = ruleset([
      reportAt("off", [[]], { severity: -1 }),
      reportAt("disabled", [[]], { severity: 0, enabled: false }),
      reportAt("doc", [["a", "x"]], {
        documentationUrl: "https://example.com/doc",
        message: "{error} ({path}) {value} {description}",
      }),
      reportAt("described", [["a", "x"]], { description: "Needs x." }),
    ])
    const results = await lint(await memoryBundle(memoryDocument(SOURCE, { a: { x: 0 } })), set)
    expect(results).toEqual([
      expect.objectContaining({
        code: "described",
        message: "at a.x",
        path: ["a", "x"],
      }),
      expect.objectContaining({
        code: "doc",
        message: "at a.x (#/a/x) 0 {description}",
        documentationUrl: "https://example.com/doc",
      }),
    ])
  })

  it("maps results to referenced files and uses their ranges; a missing member is reported in the file of its object", async () => {
    const entry = memoryDocument(SOURCE, { a: { $ref: "pet.json#/pet" } })
    const bundled = await memoryBundle(entry, { "/api/pet.json": { pet: { name: "" } } })
    const set = ruleset([reportAt("name", [["a", "name"]])])
    const [result] = await lint(bundled, set)
    expect(result).toMatchObject({ path: ["pet", "name"], source: "/api/pet.json", range: range(2, 0, 2, 2) })
    const missing = ruleset([reportAt("missing", [["a", "nope"]])])
    const [closest] = await lint(bundled, missing)
    expect(closest).toMatchObject({ path: ["pet", "nope"], source: "/api/pet.json", range: range(1, 0, 1, 2) })
  })

  it("keeps a missing member in the path, at its closest node's range, and a 0:0 range where nothing locates", async () => {
    const entry = memoryDocument(SOURCE, { a: {} })
    const set = ruleset([reportAt("deep", [["a", "b"]])])
    const [result] = await lint(await memoryBundle(entry), set)
    expect(result).toMatchObject({ path: ["a", "b"], range: range(1, 0, 1, 2) })
    const unlocated = { ...entry, locate: () => undefined }
    const [zero] = await lint(await memoryBundle(unlocated), set)
    expect(zero?.range).toEqual(range(0, 0, 0, 0))
    const throwing = ruleset([
      reportAt("t", [], {
        finalize: () => {
          throw new Error("x")
        },
      }),
    ])
    const [error] = await lint(await memoryBundle(unlocated), throwing)
    expect(error).toMatchObject({ code: "rule-error", range: range(0, 0, 0, 0) })
  })

  it("has no source in a document without one", async () => {
    const entry = memoryDocument(null, { a: { $ref: "#/b" }, b: { c: 1 } })
    const set = ruleset([reportAt("r", [["a", "c"]])])
    const results = await lint(await memoryBundle(entry), set)
    expect(results).toEqual([expect.objectContaining({ code: "r", path: ["a", "c"] })])
    expect(results[0]?.source).toBeUndefined()
  })

  it("never dereferences ProtoAPI documents", async () => {
    const data = {
      protoapi: "0.1.0",
      components: { messages: { a: { $ref: "#/components/messages/b" }, b: { x: 1 } } },
    }
    const set = ruleset(
      [
        reportAt("r", [["components", "messages", "a"]], { formats: [protoapi] }),
        reportAt("s", [["components", "messages", "a"]], { formats: [protoapi], needs: "resolved" }),
      ],
      { formats: [protoapi] },
    )
    const results = await lint(await memoryBundle(memoryDocument(SOURCE, data)), set)
    expect(brief(results)).toEqual([
      `r 1 components/messages/a at components.messages.a @${SOURCE}`,
      `s 1 components/messages/a at components.messages.a @${SOURCE}`,
    ])
  })

  it("reports an unrecognized format at the root, 0:0 when the entry cannot locate it", async () => {
    const entry = { ...memoryDocument(SOURCE, {}), locate: () => undefined }
    const named = format("Named", () => false)
    const [result] = await lint(await memoryBundle(entry), ruleset([], { formats: [named] }))
    expect(result).toMatchObject({ message: expect.stringContaining("(Named)"), range: range(0, 0, 0, 0) })
  })

  it("runs native rules without formats on an empty model, and rule errors without a source", async () => {
    const native = nativeRule("n", ["Api"], { finalize: (_state, context) => context.report({ message: "done" }) })
    const broken = reportAt("b", [], {
      finalize: () => {
        throw new Error("x")
      },
    })
    const results = await lint(await memoryBundle(memoryDocument(null, { a: 1 })), ruleset([native, broken]))
    expect(brief(results)).toEqual(["n 1  done", 'rule-error 0  Rule "b": finalize threw an exception: x'])
  })

  it("stops an aborted run between stages", async () => {
    const controller = new AbortController()
    const bundled = await memoryBundle(memoryDocument(SOURCE, { a: 1 }))
    const set = ruleset([reportAt("r", [], { finalize: () => controller.abort("stop") })])
    const error: unknown = await lint(bundled, set, { signal: controller.signal }).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(AspecLintError)
    expect(error).toMatchObject({ code: "aborted", cause: "stop" })
    const fresh = new AbortController()
    expect(await lint(bundled, ruleset([]), { signal: fresh.signal })).toEqual([])
  })
})

/** A rule named by the length of the message it reports at `at`, with a template of the property and the message. */
const report = (message: string, at: readonly (string | number)[] = []) =>
  nativeRule(`r${message.length}`, ["Api"], {
    message: "{property}|{error}",
    finalize: (_state, context) => context.report({ message, path: at }),
  })

describe("messages", () => {
  it("fill the rule's template with the report's message, its placeholders filled first", async () => {
    const results = await lint(
      await memoryBundle(memoryDocument(SOURCE, { info: { title: "t" }, "a/b": [1] })),
      ruleset([
        report("{path}"),
        report("plain", ["info", "title"]),
        report("{value}", ["info", "title"]),
        report("{value}!", ["info", "nope"]),
        report("[[{path}]]", ["a/b", 0]),
      ]),
    )
    expect(brief(results)).toEqual([
      `r6 1  The document|# @${SOURCE}`,
      `r8 1 info/nope "nope"|{value}! @${SOURCE}`,
      `r10 1 a/b/0 "0"|[[#/a~1b/0]] @${SOURCE}`,
      `r5 1 info/title "title"|plain @${SOURCE}`,
      `r7 1 info/title "title"|"t" @${SOURCE}`,
    ])
  })
})
