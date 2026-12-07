// The Spectral route (design chapter 16 §16.6.1, §16.6.2): certified rules on the tree engine, the others on the
// query automaton; the same results as `engine: "fallback"` (every rule on the automaton).

import { describe, expect, it } from "vite-plus/test"
import type { FunctionContext, LintResult } from "../../src/core/index.ts"
import { aas3, oas3, protoapi } from "../../src/model/index.ts"
import { always, brief, fn, memoryBundle, memoryDocument, ruleset, spectralRule, thenClause } from "./memory.ts"
import { lint } from "../../src/engine/lint.ts"
import { planFor } from "../../src/engine/plan.ts"
import { spectralRoutes } from "../../src/engine/spectral-route.ts"
import { canonicalFilter } from "../../src/engine/spectral-values.ts"

const SOURCE = "/api/openapi.json"

/** A filter program of a source (its other members are not read by `canonicalFilter`). */
const stubProgram = (source: string, _dialect: string) => ({
  source,
  run: () => true,
  objectOnly: false,
  keyEq: undefined,
  usesContext: false,
  usesRoot: false,
  resolving: () => () => true,
})

const both = async (
  data: unknown,
  rules: Parameters<typeof ruleset>[0],
  files: Readonly<Record<string, unknown>> = {},
): Promise<{ tree: LintResult[]; fallback: LintResult[] }> => {
  const set = ruleset(rules)
  const tree = await lint(await memoryBundle(memoryDocument(SOURCE, data), files), set, { engine: "tree" })
  const fallback = await lint(await memoryBundle(memoryDocument(SOURCE, data), files), set, { engine: "fallback" })
  return { tree, fallback }
}

const inputs: string[] = []
const record = fn("record", (input: unknown, _options, context: FunctionContext) => {
  inputs.push(`${context.path.join("/")}=${JSON.stringify(input)}`)
  return [{ message: "m" }]
})

const doc = {
  info: { title: "t", contact: { $ref: "#/defs/contact" } },
  paths: { "/a": { get: { tags: ["x"] }, put: { $ref: "#/defs/op" } } },
  defs: {
    contact: { name: "n" },
    op: { tags: ["y"], type: { $ref: "#/defs/kind" }, enum: ["a", { $ref: "#/defs/k" }] },
    kind: "array",
    k: "b",
  },
}

describe("the Spectral route", () => {
  it("runs certified rules on the tree engine (engine tree) with the fallback route's results", async () => {
    const rules = [
      spectralRule("fixed", "$.info.contact", [thenClause(always)]),
      spectralRule("deep", "$..tags", [thenClause(always)]),
      spectralRule("filtered", "$..[?(@ && @.type === 'array')]", [thenClause(always)]),
      // the same filter in two rules: evaluated once per node
      spectralRule("same-filter", "$..[?(@ && @.type === 'array')]", [thenClause(always)]),
      spectralRule("same-raw", "$..[?(@.type)]", [thenClause(always)], { resolved: false }),
      spectralRule("enum", "$..[?(@ && @.enum && @.enum.includes('b'))]", [thenClause(always)]),
      spectralRule("keys", "$.paths[*][*]~", [thenClause(always)]),
      spectralRule("raw", "$..[?(@.type)]", [thenClause(always)], { resolved: false }),
      spectralRule("field", "$.paths[*][*]", [thenClause(always, { field: "tags" })]),
      spectralRule("parent", "$.paths[*][*]^", [thenClause(always)]),
      spectralRule("named", "$..[?(@property === 'contact' && @.name)]", [thenClause(always)]),
      spectralRule("off", "$.info", [thenClause(always)], { severity: -1 }),
    ]
    const { tree, fallback } = await both(doc, rules)
    expect(brief(tree)).toEqual(brief(fallback))
    expect(tree.length).toBeGreaterThan(8)
  })

  it("hands functions the resolved tree's value at the resolved path", async () => {
    inputs.length = 0
    await both(doc, [spectralRule("r", "$.info.contact", [thenClause(record)])])
    expect(inputs).toEqual(['info/contact={"name":"n"}', 'info/contact={"name":"n"}'])
  })

  it("runs the resolved rules on the bundle and the unresolved ones on the entry as written", async () => {
    const entry = { info: { contact: { $ref: "other.json#/contact" } }, paths: {} }
    const files = { "/api/other.json": { contact: { name: "o", url: { $ref: "#/u" } }, u: "x" } }
    const rules = [
      spectralRule("resolved", "$..[?(@ && @.name)]", [thenClause(always)]),
      spectralRule("written", "$..$ref", [thenClause(always)], { resolved: false }),
    ]
    const { tree, fallback } = await both(entry, rules, files)
    expect(brief(tree)).toEqual(brief(fallback))
  })

  it("takes the tree route with engine tree only, and names why a rule is on the fallback route", () => {
    const set = ruleset([
      spectralRule("tree", "$.info", [thenClause(always)]),
      spectralRule("up", "$.info^", [thenClause(always)]),
    ])
    const plan = planFor(set, new Set())
    const tree = spectralRoutes(plan, "tree")
    expect(tree.resolved.map((rule) => rule.name)).toEqual(["tree"])
    expect([...tree.reasons.values()]).toEqual(["$.info^: parent"])
    expect(spectralRoutes(plan, "tree")).toBe(tree)
    const forced = spectralRoutes(plan, "fallback")
    expect(forced.resolved).toEqual([])
    expect([...forced.reasons.values()]).toEqual(["engine fallback", "engine fallback"])
    expect([...spectralRoutes(plan, "auto").reasons.values()]).toEqual(["engine auto", "engine auto"])
  })

  it("takes the tree route under auto for the unresolved rules the automaton would need traversal zones for", async () => {
    const set = ruleset(
      [
        spectralRule("root", "$", [thenClause(always)], { resolved: false }),
        spectralRule("operations", "$.operations.*", [thenClause(always)], { resolved: false }),
        spectralRule("resolved", "$.info", [thenClause(always)]),
      ],
      { formats: [aas3, protoapi] },
    )
    const zoned = spectralRoutes(planFor(set, new Set([aas3])), "auto")
    expect(zoned.unresolved.map((rule) => rule.name)).toEqual(["root", "operations"])
    expect(zoned.resolved).toEqual([])
    // ProtoAPI and GraphAPI documents are never dereferenced; a group without zones keeps the automaton
    expect(spectralRoutes(planFor(set, new Set([protoapi])), "auto").unresolved).toEqual([])
    const deep = ruleset([spectralRule("deep", "$..tags", [thenClause(always)], { resolved: false })])
    expect(spectralRoutes(planFor(deep, new Set([oas3])), "auto").unresolved).toEqual([])
    const data = { asyncapi: "3.0.0", info: { title: "t" }, operations: { a: { $ref: "#/x" } }, x: { action: "send" } }
    const auto = await lint(await memoryBundle(memoryDocument(SOURCE, data)), set, { engine: "auto" })
    const fallback = await lint(await memoryBundle(memoryDocument(SOURCE, data)), set, { engine: "fallback" })
    expect(brief(auto)).toEqual(brief(fallback))
    expect(auto).toHaveLength(3)
  })

  it("keeps one filter program per source, within a bound", () => {
    const first = canonicalFilter(stubProgram("@.a === 1", "nimma"))
    expect(canonicalFilter(stubProgram("@.a === 1", "nimma"))).toBe(first)
    for (let i = 0; i <= 4097; i++) canonicalFilter(stubProgram(`@.b === ${i}`, "nimma"))
    const again = stubProgram("@.a === 1", "nimma")
    expect(canonicalFilter(again)).toBe(again)
  })

  it("matches names with `~`, `/` and `*` as written (escaped path-tree keys)", async () => {
    // unescaped, `a~1b` would read as `a/b` and `~2` as `*`
    const data = { paths: { "a~1b": { get: {} }, "a/b": { get: {} }, x: { "~2": {}, y: {} } } }
    const rules = [
      spectralRule("tilde", "$.paths['a~1b'].get", [thenClause(always)]),
      spectralRule("star", "$.paths[*]['~2']", [thenClause(always)]),
      spectralRule("deep", "$..['a~1b']", [thenClause(always)], { resolved: false }),
    ]
    const { tree, fallback } = await both(data, rules)
    expect(brief(tree)).toEqual(brief(fallback))
    expect(tree).toHaveLength(3)
  })
})
