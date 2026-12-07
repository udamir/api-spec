// The v1 adapter: native rules without a tree-rule port run their `check` on the tree engine, the same under `engine:
// "tree"` and `"auto"`.

import { describe, expect, it } from "vite-plus/test"
import { defineRule, type LintResult, type ModelNode, type NativeRule, type NodeView } from "../../../src/core/index.ts"
import { oas3 } from "../../../src/model/index.ts"
import { memoryBundle, memoryDocument, nativeRule, ruleset } from "../memory.ts"
import { lint } from "../../../src/engine/lint.ts"
import type { LintOptions } from "../../../src/engine/types.ts"
import { RuleCtx } from "../../../src/engine/tree/context.ts"
import { adaptNative, adaptNatives } from "../../../src/engine/tree/v1.ts"

const SOURCE = "/api/openapi.json"

const document = {
  openapi: "3.0.3",
  info: { title: "t", version: "1" },
  paths: {
    "/pets": {
      get: {
        operationId: "list",
        parameters: [{ $ref: "other.json#/limit" }],
        responses: { "200": { $ref: "#/components/responses/Ok" }, "404": { $ref: "#/components/responses/Gone" } },
      },
    },
  },
  components: {
    responses: { Ok: { description: "", content: { "a/b": { schema: { enum: ["a"], type: "string" } } } } },
  },
}

const both = async (rules: NativeRule[], options: LintOptions = {}): Promise<LintResult[][]> => {
  const out: LintResult[][] = []
  for (const engine of ["tree", "auto"] as const) {
    const bundled = await memoryBundle(memoryDocument(SOURCE, document), {
      "/api/other.json": { limit: { name: "limit", in: "query" } },
    })
    out.push(await lint(bundled, ruleset(rules, { formats: [oas3] }), { ...options, engine }))
  }
  return out
}

const expectSame = async (rules: NativeRule[], options: LintOptions = {}): Promise<LintResult[]> => {
  const [tree, auto] = await both(rules, options)
  expect(auto).toEqual(tree)
  return tree ?? []
}

const boom = (stage: string) => (): never => {
  throw new Error(stage)
}

describe("v1 native rules on the tree engine", () => {
  it("see the same nodes, parents, properties and places", async () => {
    const results = await expectSame([
      nativeRule("op", ["Operation", "oas:Operation"], {
        when: (node) => node.get("name") === "list",
        check: (node, context) =>
          context.report({
            message: `${String(node.get("method"))} ${String(node.parent("oas:PathItem")?.get("path"))}`,
            path: ["responses"],
          }),
      }),
      nativeRule("response", ["oas:Response", "oas:Reference"], {
        check: (node, context) => {
          const from = context.referencedFrom?.(node)
          context.report({
            message: `${node.kind} ${node.scope ?? "-"} ${node.canonical.join(",")} ${node.pointer()}`,
            ...(from === undefined ? {} : { from: { at: from, message: "site" } }),
            related: [{ at: node.parent() ?? node }],
          })
        },
      }),
      nativeRule("root", ["Api"], {
        when: (node) => node.parent() === undefined,
        check: (node, context) => context.report({ message: `root ${node.parent("Operation") === undefined}` }),
      }),
      nativeRule("never", ["oas:Response"], { when: () => false, check: boom("never") }),
      nativeRule("enum", ["Enum"], {
        check: (node, context) => context.report({ message: "enum", at: node, onKey: true, suggest: ["b"] }),
      }),
    ])
    expect(results.length).toBeGreaterThan(4)
  })

  it("collect in `create`, read the model index in `finalize`, written references, sources and unresolved references", async () => {
    const seen: ModelNode[] = []
    const results = await expectSame(
      [
        nativeRule("collect", ["oas:Reference"], {
          create: () => [],
          check: (node, context, state) => {
            if (Array.isArray(state)) state.push(node)
            seen.push(node)
            context.report({
              message: `written ${context.writtenRef?.(node)?.ref ?? "-"} ${String(context.sourceDocument?.("x"))}`,
            })
          },
          finalize: (state, context) => {
            const count = Array.isArray(state) ? state.length : -1
            context.report({ message: `${count} references, ${context.nodes("oas:Response").length} responses` })
            for (const unresolved of context.unresolvedReferences?.() ?? [])
              context.report({ message: unresolved.message, path: unresolved.path })
            context.report({ message: "at root", at: context.nodes("Api")[0] as ModelNode })
          },
        }),
      ],
      { sourceDocuments: new Map([["x", { y: 1 }]]) },
    )
    expect(results.map((r) => r.message)).toContain("3 references, 1 responses")
    expect(seen.every((node) => node.kind === "oas:Reference")).toBe(true)
  })

  it("report failures of `create`, `check` and `finalize`, and reports without a message, as the model did", async () => {
    await expectSame([
      nativeRule("create", ["Operation"], { create: boom("create"), check: boom("check") }),
      nativeRule("check", ["Operation"], { check: boom("check") }),
      nativeRule("finalize", ["Api"], { finalize: boom("finalize") }),
      nativeRule("finalize-only", ["oas:Nothing"], { create: boom("create") }),
      nativeRule("message", ["Api"], { check: (_node, context) => context.report(JSON.parse('{"path":[]}')) }),
    ])
  })

  it("run on the resolved tree for rules that need it", async () => {
    await expectSame([
      nativeRule("resolved", ["oas:Response"], {
        needs: "resolved",
        check: (node, context) => context.report({ message: `${node.pointer()} ${typeof context.writtenRef}` }),
      }),
    ])
  })
})

const messages = (results: LintResult[] | undefined): string[] =>
  (results ?? []).filter((result) => result.code === "op").map((result) => result.message)

describe("the adapter", () => {
  it("adapts a rule and a list once", () => {
    const rule = nativeRule("a", ["Api"])
    expect(adaptNative(rule)).toBe(adaptNative(rule))
    expect(adaptNative(rule)).toMatchObject({ type: "tree", name: "a", versions: null, families: null })
    const list = [rule]
    expect(adaptNatives(list)).toBe(adaptNatives(list))
  })

  it("runs a rule's port to the tree-rule API instead of adapting `check`", async () => {
    const port = defineRule({
      id: "op",
      severity: "warn",
      kinds: ["oas:Operation"],
      visit: (node, ctx) => ctx.report({ message: `tree ${String(node.key)}` }),
    })
    const rule = nativeRule("op", ["oas:Operation"], {
      check: (node, context) => context.report({ message: `model ${String(node.key)}` }),
      tree: port,
    })
    expect(adaptNative(rule)).toMatchObject({ type: "tree", name: "op", rule: port, versions: null })
    expect(adaptNative(rule, true).rule).not.toBe(port)
    expect(adaptNative(rule, true)).toBe(adaptNative(rule, true))
    const list = [rule]
    expect(adaptNatives(list, true)).toBe(adaptNatives(list, true))
    expect(adaptNatives(list, true)).not.toBe(adaptNatives(list))
    const [tree] = await both([rule])
    expect(messages(tree)).toEqual(["tree get"])
    const versioned = nativeRule("v", ["Api"], { tree: { ...port, versions: ["oas3_0"] } })
    expect(adaptNative(versioned).versions).toEqual(["oas3_0"])
  })

  it("adapts a rule without v1 kinds to no kind", () => {
    const { on: _on, ...bare } = nativeRule("bare", ["Api"])
    expect(adaptNative(bare).rule.kinds).toEqual([])
  })

  it("does nothing outside a tree run", () => {
    const tree = adaptNative(nativeRule("b", ["Api"], { check: boom("check"), finalize: boom("finalize") }))
    const view = {} as NodeView
    const ctx = { state: undefined } as never
    expect(() => tree.rule.visit?.(view, ctx)).not.toThrow()
    expect(() => tree.rule.finalize?.(ctx)).not.toThrow()
    expect(RuleCtx).toBeDefined()
    expect(defineRule).toBeDefined()
  })
})
