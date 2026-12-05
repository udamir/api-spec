// The tree route of native rules: a rule's tree-rule port sees `$ref`s as written in their files (`node.ref()`).

import { describe, expect, it } from "vite-plus/test"
import { defineRule } from "@aspec/lint-core"
import { oas3 } from "@aspec/lint-model"
import { memoryBundle, memoryDocument, nativeRule, ruleset } from "../test/memory.ts"
import { lint } from "./lint.ts"

const document = {
  openapi: "3.0.3",
  info: { title: "t", version: "1" },
  paths: { "/pets": { get: { parameters: [{ $ref: "other.json#/limit" }], responses: {} } } },
}

describe("the tree route", () => {
  it("hands tree-rule ports the `$ref` as written at a site", async () => {
    const port = defineRule({
      id: "ref",
      severity: "warn",
      kinds: ["oas:Parameter"],
      visit: () => undefined,
      ref: (node, ctx) => ctx.report({ message: `written ${String(node.ref()?.written)}` }),
    })
    const rule = nativeRule("ref", ["oas:Parameter"], { tree: port })
    const bundled = await memoryBundle(memoryDocument("/api/openapi.json", document), {
      "/api/other.json": { limit: { name: "limit", in: "query" } },
    })
    const results = await lint(bundled, ruleset([rule], { formats: [oas3] }), { engine: "tree" })
    expect(results.filter((result) => result.code === "ref").map((result) => result.message)).toEqual([
      "written other.json#/limit",
    ])
  })
})
