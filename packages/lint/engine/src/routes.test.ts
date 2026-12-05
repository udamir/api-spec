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

describe("engine routes", () => {
  it("run every rule on the model crawl (model), the tree engine (tree), or per rule (auto)", async () => {
    const rules = [ported("a"), ported("b", { route: "model" })]
    expect(await engines(rules, "model")).toEqual(["a model", "b model"])
    expect(await engines(rules, "tree")).toEqual(["a tree", "b tree"])
    expect(await engines(rules, "auto")).toEqual(["a tree", "b model"])
    expect(await engines([ported("a")], "auto")).toEqual(["a tree"])
    expect(await engines([ported("b", { route: "model" })], "auto")).toEqual(["b model"])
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
