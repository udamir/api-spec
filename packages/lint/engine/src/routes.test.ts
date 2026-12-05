// Engine routes of native rules (`engine: "model" | "tree" | "auto"`): per rule, cached per rule list.

import { describe, expect, it } from "vite-plus/test"
import { defineRule, type NativeRule } from "@aspec/lint-core"
import { oas3 } from "@aspec/lint-model"
import { memoryBundle, memoryDocument, nativeRule, ruleset } from "../test/memory.ts"
import { lint } from "./lint.ts"
import { byNeeds, routesOf } from "./routes.ts"

const document = {
  openapi: "3.0.3",
  info: { title: "t", version: "1" },
  paths: { "/pets": { get: { responses: {} } } },
}

/** A rule whose v1 `check` and tree-rule port report which engine ran them. */
const ported = (name: string, extra: Partial<NativeRule> = {}): NativeRule =>
  nativeRule(name, ["oas:Operation"], {
    check: (_node, context) => context.report({ message: "model" }),
    tree: defineRule({
      id: name,
      severity: "warn",
      kinds: ["oas:Operation"],
      visit: (_node, ctx) => ctx.report({ message: "tree" }),
    }),
    ...extra,
  })

const engines = async (rules: NativeRule[], engine: "model" | "tree" | "auto"): Promise<string[]> => {
  const bundled = await memoryBundle(memoryDocument("/api/openapi.json", document))
  const results = await lint(bundled, ruleset(rules, { formats: [oas3] }), { engine })
  return results.map((result) => `${result.code} ${result.message}`).toSorted()
}

/** A rule on the document kind that reports the kind and whether it saw the document's value. */
const onDocument = (name: string, extra: Partial<NativeRule> = {}): NativeRule =>
  nativeRule(name, ["oas:Document"], {
    check: (node, context) => context.report({ message: `${node.kind} ${String(node.value === document)}` }),
    ...extra,
  })

/** The results of a run and the model nodes it visited. */
const crawled = async (rules: NativeRule[], engine: "model" | "auto"): Promise<[string[], number]> => {
  const bundled = await memoryBundle(memoryDocument("/api/openapi.json", document))
  const stats = { visited: 0, replayed: 0, calls: 0, memoHits: 0, modelNodes: 0, resolved: false }
  const results = await lint(bundled, ruleset(rules, { formats: [oas3] }), { engine, stats })
  return [results.map((result) => `${result.code} ${result.message}`), stats.modelNodes]
}

describe("engine routes", () => {
  it("run every rule on the model crawl (model), the tree engine (tree), or per rule (auto)", async () => {
    const rules = [ported("a"), ported("b", { route: "model" })]
    expect(await engines(rules, "model")).toEqual(["a model", "b model"])
    expect(await engines(rules, "tree")).toEqual(["a tree", "b tree"])
    expect(await engines(rules, "auto")).toEqual(["a tree", "b model"])
    expect(await engines([ported("a")], "auto")).toEqual(["a tree"])
    expect(await engines([ported("b", { route: "model" })], "auto")).toEqual(["b model"])
  })

  it("run rules routed to the model on the document kind alone at the document node, without the crawl", async () => {
    const report = ["a oas:Document true"]
    expect(await crawled([onDocument("a", { route: "model" })], "auto")).toEqual([report, 1])
    // a rule on another kind, or one not routed to the model, needs the crawl
    expect((await crawled([onDocument("a", { route: "model" }), ported("b", { route: "model" })], "auto"))[1]).toBe(6)
    expect(await crawled([onDocument("a")], "model")).toEqual([report, 6])
  })

  it("are the same lists for the same rule list", () => {
    const a = ported("a")
    const b = ported("b", { route: "model" })
    const resolved = ported("c", { needs: "resolved" })
    const rules = [a, b, resolved]
    expect(routesOf(rules, "auto")).toBe(routesOf(rules, "auto"))
    expect(routesOf(rules, "auto")).toEqual({ tree: [a, resolved], model: [b] })
    expect(routesOf(rules, "tree")).toEqual({ tree: rules, model: [] })
    expect(routesOf(rules, "model")).toEqual({ tree: [], model: rules })
    expect(routesOf([a], "auto").tree).toEqual([a])
    expect(byNeeds(rules)).toBe(byNeeds(rules))
    expect(byNeeds(rules)).toEqual({ raw: [a, b], resolved: [resolved] })
  })
})
