import type { FunctionContext, JsonPath } from "@aspec/lint-core"
import { describe, expect, it } from "vite-plus/test"
import {
  always,
  brief,
  fn,
  memoryBundle,
  memoryDocument,
  ruleset,
  spectralRule,
  thenClause,
  truthy,
} from "../test/memory.ts"
import { lint } from "./lint.ts"
import type { LintStats } from "./types.ts"

const SOURCE = "/api/openapi.json"

const run = async (
  data: unknown,
  rules: Parameters<typeof ruleset>[0],
  stats?: LintStats,
  engine?: "fallback" | "auto",
) =>
  lint(await memoryBundle(memoryDocument(SOURCE, data)), ruleset(rules), {
    ...(stats === undefined ? {} : { stats }),
    ...(engine === undefined ? {} : { engine }),
  })

const newStats = (): LintStats => ({ visited: 0, replayed: 0, calls: 0, memoHits: 0, modelNodes: 0, resolved: false })

/** The results of a shared node given once per origin (rule `code`). */
const onceAt = (code: string) => [
  `${code} 1 d inside @${SOURCE}`,
  `${code} 1 d missing @${SOURCE}`,
  `${code} 1 s inside @${SOURCE}`,
  `${code} 1 s missing @${SOURCE}`,
  `${code} 1 z elsewhere @${SOURCE}`,
  `${code} 1 s/q below @${SOURCE}`,
]
describe("compat rules", () => {
  it("calls the then functions on every lint target and templates the messages", async () => {
    const rule = spectralRule("info-title", "$.info", [
      thenClause(truthy, { field: "title" }),
      thenClause(truthy, { field: "@key" }),
    ])
    const results = await run({ info: { version: "1" } }, [rule])
    expect(brief(results)).toEqual([`info-title 1 info info.title is not truthy @${SOURCE}`])
  })

  it("strips a leading `$` segment of a matched path, as lintNode does", async () => {
    const results = await run({ $: { a: 1 } }, [spectralRule("dollar", "$.$.a", [thenClause(always)])])
    expect(brief(results)).toEqual([`dollar 1  at a @${SOURCE}`])
  })

  it("runs unresolved rules on the entry as written and resolved rules on the resolved tree", async () => {
    const data = { a: { $ref: "#/defs/x" }, defs: { x: { name: "" } } }
    const field = thenClause(truthy, { field: "name" })
    const results = await run(data, [
      spectralRule("raw", "$.a", [field], { resolved: false }),
      spectralRule("resolved", "$.a", [field]),
    ])
    expect(brief(results)).toEqual([
      `raw 1 a a.name is not truthy @${SOURCE}`,
      `resolved 1 defs/x/name name is not truthy @${SOURCE}`,
    ])
  })

  it("awaits async functions and reports their results after the synchronous ones", async () => {
    const later = fn("later", async () => [{ message: "async" }])
    const none = fn("none", async () => undefined)
    const results = await run({ a: 1 }, [
      spectralRule("r", "$", [thenClause(later), thenClause(none), thenClause(always)]),
    ])
    expect(brief(results)).toEqual([`r 1  at @${SOURCE}`, `r 1  async @${SOURCE}`])
  })

  it("turns exceptions, rejections and invalid outputs into one rule-error per rule (D-07)", async () => {
    const throws = fn("throws", () => {
      throw new Error("boom")
    })
    const throwsValue = fn("throwsValue", () => {
      throw "text"
    })
    const rejects = fn("rejects", () => Promise.reject(new Error("no")))
    const notArray = fn("notArray", () => "text" as never)
    const badItem = fn("badItem", () => [{ message: 1 }] as never)
    // `String` throws on an object without a prototype, so Spectral's `decodeSegmentFragment` would fail the lint
    const badPath = fn("badPath", () => [{ message: "m", path: [Object.create(null)] }] as never)
    const results = await run({ a: 1 }, [
      spectralRule("a-throws", "$", [thenClause(throws), thenClause(throws)]),
      spectralRule("b-throws", "$", [thenClause(throwsValue)]),
      spectralRule("c-rejects", "$", [thenClause(rejects)]),
      spectralRule("d-not-array", "$", [thenClause(notArray)]),
      spectralRule("e-bad-item", "$", [thenClause(badItem)]),
      spectralRule("f-bad-path", "$", [thenClause(badPath)]),
      spectralRule("g-invalid-given", "$.a[?(@.x ==", [thenClause(always)]),
    ])
    expect(brief(results)).toEqual([
      `rule-error 0  Rule "g-invalid-given": Invalid given "$.a[?(@.x ==": Invalid JSONPath "$.a[?(@.x ==": unexpected "[" at position 3 @${SOURCE}`,
      `rule-error 0  Rule "a-throws": Function "throws" threw an exception: boom @${SOURCE}`,
      `rule-error 0  Rule "b-throws": Function "throwsValue" threw an exception @${SOURCE}`,
      `rule-error 0  Rule "d-not-array": Function "notArray" failed: it returned something other than an array @${SOURCE}`,
      `rule-error 0  Rule "e-bad-item": Function "badItem" failed: invalid result @${SOURCE}`,
      `rule-error 0  Rule "f-bad-path": Function "badPath" failed: invalid result @${SOURCE}`,
      `rule-error 0  Rule "c-rejects": Function "rejects" failed: no @${SOURCE}`,
    ])
  })

  it("reads every result path segment as Spectral's decodeSegmentFragment does: anything but a string through String", async () => {
    const nested = fn("nested", (_input, _options, context) => [
      { message: "m", path: [context.path, "a", 0, null, true] as never },
    ])
    const results = await run({ a: { a: [{ null: { true: 1 } }] } }, [spectralRule("r", "$.a", [thenClause(nested)])])
    expect(results.map((result) => result.path)).toEqual([["a", "a", "0", "null", "true"]])
  })

  it("passes Spectral's context: document, inventory, rule, path, options default null", async () => {
    const seen: { options: unknown; context: FunctionContext }[] = []
    const spy = fn("spy", (_input, options, context) => {
      seen.push({ options, context: { ...context } })
    })
    const rule = spectralRule("spy", "$.a", [thenClause(spy)], { description: "d", formats: null })
    await run({ a: { $ref: "#/b" }, b: { c: 1 } }, [rule])
    const [call] = seen
    expect(call?.options).toBeNull()
    expect(call?.context.path).toEqual(["a"])
    expect(call?.context.rule).toEqual({
      name: "spy",
      description: "d",
      message: null,
      severity: 1,
      resolved: true,
      formats: null,
    })
    const inventory = call?.context.documentInventory
    expect(inventory?.resolved).toEqual({ a: { c: 1 }, b: { c: 1 } })
    expect(inventory?.unresolved).toBe(call?.context.document.data)
    expect(inventory?.formats).toBeNull()
    expect(inventory?.referencedDocuments).toEqual({})
    expect(inventory?.graph?.overallOrder()).toEqual([SOURCE, `${SOURCE}#/b`])
    expect(inventory?.findAssociatedItemForPath(["a", "c"], true)?.path).toEqual(["b", "c"])
    expect(inventory?.findAssociatedItemForPath(["a", "c"], false)).toMatchObject({
      path: ["a"],
      missingPropertyPath: ["a", "c"],
    })
  })

  it("memoizes functions that declare a memoKey and rebases their result paths", async () => {
    let calls = 0
    const memo = fn(
      "memo",
      (_input, _options, context) => {
        calls++
        return [
          { message: "inside" },
          { message: "elsewhere", path: ["z"] },
          { message: "below", path: [...context.path, "q"] },
        ]
      },
      { memoKey: () => "" },
    )
    const quiet = fn("quiet", () => (calls++, undefined), { memoKey: () => "" })
    const asyncMemo = fn("asyncMemo", async () => (calls++, undefined), { memoKey: () => "" })
    const shared = { q: 1 }
    const stats = newStats()
    const rule = spectralRule("memo", ["$.a", "$.b"], [thenClause(memo), thenClause(quiet), thenClause(asyncMemo)], {
      resolved: false,
    })
    const results = await run({ a: shared, b: shared, z: 0 }, [rule], stats)
    expect(calls).toBe(4)
    expect(stats.memoHits).toBe(2)
    expect(stats.calls).toBe(4)
    expect(brief(results)).toEqual([
      `memo 1 a inside @${SOURCE}`,
      `memo 1 b inside @${SOURCE}`,
      `memo 1 z elsewhere @${SOURCE}`,
      `memo 1 a/q below @${SOURCE}`,
      `memo 1 b/q below @${SOURCE}`,
    ])
  })

  it("gives the output of a shared node once per origin, not once per place of the resolved tree", async () => {
    let calls = 0
    const memo = (name: string) =>
      fn(
        name,
        (_input, _options, context) => (
          calls++,
          [
            { message: "inside" },
            { message: "below", path: [...context.path, "q"] },
            { message: "missing", path: [...context.path, "nope"] },
            { message: "elsewhere", path: ["z"] },
          ]
        ),
        { memoKey: () => "" },
      )
    const data = {
      a: { $ref: "#/s" },
      b: { $ref: "#/s" },
      c: { p: { $ref: "#/s" } },
      d: { $ref: "#/s", description: "sibling" },
      w: { $ref: "#/v" },
      v: { p: { $ref: "#/s" } },
      s: { q: 1 },
      z: 0,
    }
    const stats = newStats()
    const places = ["$.a", "$.b", "$.c.p", "$.d", "$.w.p", "$.s"]
    const results = await run(data, [spectralRule("m1", places, [thenClause(memo("first"))])], stats)
    // the first call at the schema as written, which has no key
    const second = await run(data, [spectralRule("m2", places.toReversed(), [thenClause(memo("second"))])], stats)
    expect(calls).toBe(2)
    expect(stats.memoHits).toBe(10)
    expect(brief(results)).toEqual(onceAt("m1"))
    expect(brief(second)).toEqual(onceAt("m2"))
    // the same on the fallback route (the query automaton)
    const fallback = await run(data, [spectralRule("m1", places, [thenClause(memo("first"))])], newStats(), "fallback")
    expect(brief(fallback)).toEqual(onceAt("m1"))
    const reversed = places.toReversed()
    const fallback2 = await run(
      data,
      [spectralRule("m2", reversed, [thenClause(memo("second"))])],
      newStats(),
      "fallback",
    )
    expect(brief(fallback2)).toEqual(onceAt("m2"))
  })

  it("keys the memo by node and by memoKey", async () => {
    let calls = 0
    const byFirst = fn("byFirst", () => (calls++, [{ message: "m" }]), { memoKey: (path: JsonPath) => String(path[0]) })
    const shared = { q: 1 }
    const rule = spectralRule("keyed", ["$.a", "$.b", "$.c", "$.a"], [thenClause(byFirst)], { resolved: false })
    await run({ a: shared, b: shared, c: { q: 2 } }, [rule])
    expect(calls).toBe(3)
  })

  it("rejects results that are not objects", async () => {
    const results = await run({ a: 1 }, [spectralRule("r", "$", [thenClause(fn("scalar", () => [1] as never))])])
    expect(brief(results)).toEqual([`rule-error 0  Rule "r": Function "scalar" failed: invalid result @${SOURCE}`])
  })

  it("replays matches below shared subtrees and counts the walk", async () => {
    const data = { a: { $ref: "#/s" }, b: { $ref: "#/s" }, s: { p: { q: 1 } } }
    const stats = newStats()
    const paths: JsonPath[] = []
    const spy = fn("spy", (_input, _options, context) => {
      paths.push(context.path)
    })
    // the query automaton of the fallback route counts its walk and its replays
    await run(data, [spectralRule("deep", "$..q", [thenClause(spy)])], stats, "fallback")
    const expected = [
      ["a", "p", "q"],
      ["b", "p", "q"],
      ["s", "p", "q"],
    ]
    expect(paths).toEqual(expected)
    expect(stats.replayed).toBeGreaterThan(0)
    expect(stats.visited).toBeGreaterThan(0)
    // the tree route follows the references and replays what it recorded below `s`
    paths.length = 0
    await run(data, [spectralRule("deep", "$..q", [thenClause(spy)])], newStats(), "auto")
    expect(paths).toEqual(expected)
    expect(stats.resolved).toBe(true)
  })

  it("does not replay when replay is off", async () => {
    const data = { a: { $ref: "#/s" }, b: { $ref: "#/s" }, s: { p: { q: 1 } } }
    const stats = newStats()
    const bundled = await memoryBundle(memoryDocument(SOURCE, data))
    await lint(bundled, ruleset([spectralRule("deep", "$..q", [thenClause(always)])]), { replay: false, stats })
    expect(stats.replayed).toBe(0)
  })

  it("matches only `$` on a scalar document", async () => {
    const results = await run("text", [spectralRule("root", ["$", "$.a"], [thenClause(always)])])
    expect(brief(results)).toEqual([`root 1  at @${SOURCE}`])
  })
})
