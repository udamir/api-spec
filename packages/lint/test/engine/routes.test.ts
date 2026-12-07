// Engine routes of native rules (`engine: "tree" | "auto"`): per rule, cached per rule list.

import { describe, expect, it } from "vite-plus/test"
import { defineRule, type NativeRule } from "../../src/core/index.ts"
import { oas3 } from "../../src/model/index.ts"
import { memoryBundle, memoryDocument, nativeRule, ruleset } from "./memory.ts"
import { lint } from "../../src/engine/lint.ts"
import { byNeeds, routesOf } from "../../src/engine/routes.ts"

const document = {
  openapi: "3.0.3",
  info: { title: "t", version: "1" },
  paths: { "/pets": { get: { responses: {} } } },
}

/** A rule whose v1 `check` and tree-rule port report which form ran, and where. */
const ported = (name: string, extra: Partial<NativeRule> = {}): NativeRule =>
  nativeRule(name, ["oas:Operation"], {
    check: (node, context) => context.report({ message: `v1 ${node.pointer()}` }),
    tree: defineRule({
      id: name,
      severity: "warn",
      kinds: ["oas:Operation"],
      visit: (_node, ctx) => ctx.report({ message: "tree" }),
    }),
    ...extra,
  })

/** A rule on the document kind that reports the kind and whether it saw the document's value. */
const onDocument = (name: string, extra: Partial<NativeRule> = {}): NativeRule =>
  nativeRule(name, ["oas:Document"], {
    check: (node, context) => context.report({ message: `${node.kind} ${String(node.value === document)}` }),
    ...extra,
  })

const engines = async (rules: NativeRule[], engine: "tree" | "auto"): Promise<string[]> => {
  const bundled = await memoryBundle(memoryDocument("/api/openapi.json", document))
  const results = await lint(bundled, ruleset(rules, { formats: [oas3] }), { engine })
  return results.map((result) => `${result.code} ${result.message}`).toSorted()
}

describe("engine routes", () => {
  it("run every port on the tree engine (tree), the document route's rules as their v1 form under auto", async () => {
    const rules = [ported("a"), ported("b", { route: "document" })]
    expect(await engines(rules, "tree")).toEqual(["a tree", "b tree"])
    expect(await engines(rules, "auto")).toEqual(["a tree", "b v1 /paths/~1pets/get"])
    expect(await engines([ported("a")], "auto")).toEqual(["a tree"])
    expect(await engines([ported("b", { route: "document" })], "auto")).toEqual(["b v1 /paths/~1pets/get"])
  })

  it("run the document route's rules on the document kind at the document node", async () => {
    expect(await engines([onDocument("a", { route: "document" })], "auto")).toEqual(["a oas:Document true"])
    expect(await engines([onDocument("a", { route: "document" }), onDocument("b")], "auto")).toEqual([
      "a oas:Document true",
      "b oas:Document true",
    ])
  })

  it("are the same lists for the same rule list", () => {
    const a = ported("a")
    const b = ported("b", { route: "document" })
    const resolved = ported("c", { needs: "resolved" })
    const rules = [a, b, resolved]
    expect(routesOf(rules, "auto")).toBe(routesOf(rules, "auto"))
    expect(routesOf(rules, "auto")).toEqual({ tree: [a, resolved], document: [b] })
    expect(routesOf(rules, "fallback")).toEqual({ tree: [a, resolved], document: [b] })
    expect(routesOf(rules, "tree")).toEqual({ tree: rules, document: [] })
    expect(routesOf([b], "auto")).toEqual({ tree: [], document: [b] })
    expect(routesOf([a], "auto").tree).toEqual([a])
    expect(byNeeds(rules)).toBe(byNeeds(rules))
    expect(byNeeds(rules)).toEqual({ raw: [a, b], resolved: [resolved] })
  })
})
