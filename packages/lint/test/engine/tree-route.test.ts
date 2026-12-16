// The tree route of native rules: a rule's tree-rule port sees `$ref`s as written in their files (`node.ref()`).

import { describe, expect, it } from "vite-plus/test"
import { defineRule } from "../../src/core/index.ts"
import { oas3 } from "../../src/model/index.ts"
import { memoryBundle, memoryDocument, nativeRule, ruleset } from "./memory.ts"
import { lint } from "../../src/engine/lint.ts"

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

  it("hands rules the bundle's facts: the references as written and the sites that do not resolve", async () => {
    const port = defineRule({
      id: "facts",
      severity: "warn",
      kinds: ["Api"],
      visit: (_node, ctx) => {
        const written = ctx.bundle?.writtenRef(["paths", "/pets", "get", "parameters", 0])
        const unresolved = ctx.bundle?.unresolved().length
        const range = ctx.bundle?.range?.(["info"])
        ctx.report({ message: `${String(written?.ref)} ${String(unresolved)} ${String(range?.start.line)}` })
      },
    })
    const rule = nativeRule("facts", ["Api"], { tree: port })
    const bundled = await memoryBundle(memoryDocument("/api/openapi.json", document))
    const results = await lint(bundled, ruleset([rule], { formats: [oas3] }))
    expect(results.filter((result) => result.code === "facts").map((result) => result.message)).toEqual([
      "other.json#/limit 1 1",
    ])
  })

  it('follows references for `follow: "resolved"` path rules in the walk of the bundle', async () => {
    const seen: string[] = []
    const port = defineRule({
      id: "followed",
      severity: "warn",
      follow: "resolved",
      paths: {
        openapi: {
          "/paths": {
            "/*": {
              "/*": {
                "/parameters": {
                  "/*": {
                    visit: (node, ctx) => {
                      seen.push(`${node.path.join("/")} @ ${node.writtenPath.join("/")}`)
                      ctx.report({ message: "here" })
                    },
                  },
                },
              },
            },
          },
        },
      },
    })
    const rule = nativeRule("followed", [], { tree: port })
    const local = {
      ...document,
      paths: { "/pets": { get: { parameters: [{ $ref: "#/components/parameters/limit" }], responses: {} } } },
      components: { parameters: { limit: { name: "limit", in: "query" } } },
    }
    const single = await memoryBundle(memoryDocument("/api/openapi.json", local))
    const results = await lint(single, ruleset([rule], { formats: [oas3] }))
    expect(seen).toEqual(["paths//pets/get/parameters/0 @ components/parameters/limit"])
    // the report is at the written path
    expect(results.filter((result) => result.code === "followed").map((result) => result.path)).toEqual([
      ["components", "parameters", "limit"],
    ])
    seen.length = 0
    const bundled = await memoryBundle(memoryDocument("/api/openapi.json", document), {
      "/api/other.json": { limit: { name: "limit", in: "query" } },
    })
    await lint(bundled, ruleset([rule], { formats: [oas3] }))
    expect(seen).toHaveLength(1)
  })
})
