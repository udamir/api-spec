// `leave` visitors (post-order) and scoped collectors (one state per owner node), design chapter 16 §16.4.2, §16.4.5.

import { describe, expect, it } from "vite-plus/test"
import { defineRule, toPointer, type NodeView, type RuleContext } from "../../../src/core/index.ts"
import { runRules } from "../tree.ts"
import { treeRule } from "../../../src/engine/tree/rules.ts"

const arazzo = {
  arazzo: "1.0.0",
  info: { title: "t", version: "1" },
  sourceDescriptions: [{ name: "api", url: "openapi.yaml", type: "openapi" }],
  workflows: [
    {
      workflowId: "one",
      steps: [
        { stepId: "a", operationId: "x" },
        { stepId: "a", operationId: "y" },
      ],
    },
    { workflowId: "two", steps: [{ stepId: "a", operationId: "z" }] },
  ],
}

const at = (node: NodeView): string => toPointer(node.path)

describe("leave visitors", () => {
  it("run after the node's children, at the node, once per node", () => {
    const log: string[] = []
    runRules(
      [
        defineRule({
          id: "order",
          severity: "warn",
          kinds: ["arazzo:Workflow", "arazzo:Step"],
          visit: (node) => void log.push(`visit ${node.kind} ${at(node)}`),
          leave: (node) => void log.push(`leave ${node.kind} ${at(node)} ${String(node.value !== undefined)}`),
        }),
      ],
      arazzo,
    )
    expect(log).toEqual([
      "visit arazzo:Workflow /workflows/0",
      "visit arazzo:Step /workflows/0/steps/0",
      "leave arazzo:Step /workflows/0/steps/0 true",
      "visit arazzo:Step /workflows/0/steps/1",
      "leave arazzo:Step /workflows/0/steps/1 true",
      "leave arazzo:Workflow /workflows/0 true",
      "visit arazzo:Workflow /workflows/1",
      "visit arazzo:Step /workflows/1/steps/0",
      "leave arazzo:Step /workflows/1/steps/0 true",
      "leave arazzo:Workflow /workflows/1 true",
    ])
  })

  it("are skipped where `once` skipped the visit, and report rule errors", () => {
    const doc = {
      openapi: "3.1.0",
      info: { title: "t", version: "1" },
      paths: { "/a": { get: { responses: { 200: { $ref: "#/components/responses/ok" } } } } },
      components: { responses: { ok: { description: "ok" } } },
    }
    const log: string[] = []
    const sink = runRules(
      [
        defineRule({
          id: "once",
          severity: "warn",
          kinds: ["oas:Response"],
          leave: (node) => void log.push(`leave ${at(node)}`),
        }),
        defineRule({
          id: "throws",
          severity: "warn",
          kinds: ["oas:Info"],
          leave: () => {
            throw new Error("boom")
          },
        }),
      ],
      doc,
    )
    expect(log).toEqual(["leave /components/responses/ok"])
    expect(sink.results.map((r) => r.message)).toEqual(['Rule "throws": Function "leave" threw an exception: boom'])
  })
})

describe("leave visitors on kinds and labels", () => {
  it("run on primitive kind nodes and labels, once over the scopes a value is visited in", () => {
    const doc = {
      openapi: "3.1.0",
      info: { title: "t", version: "1" },
      paths: {
        "/p": {
          get: {
            parameters: [{ name: "l", in: "query", schema: { $ref: "#/components/schemas/Limit" } }],
            responses: {
              200: { description: "ok", content: { "a/b": { schema: { $ref: "#/components/schemas/Limit" } } } },
            },
          },
        },
      },
      components: { schemas: { Limit: { type: "integer", enum: [1, 2] } } },
    }
    const log: string[] = []
    runRules(
      [
        defineRule({
          id: "leaves",
          severity: "warn",
          kinds: ["oas:Schema", "EnumValue"],
          leave: (node) => void log.push(`${node.kind} ${at(node)} ${node.scope ?? "-"}`),
        }),
      ],
      doc,
    )
    expect(log).toEqual([
      "oas:EnumValue /components/schemas/Limit/enum/0 request",
      "oas:EnumValue /components/schemas/Limit/enum/1 request",
      "oas:Schema /components/schemas/Limit request",
      // `once` admits an object once; primitives every time, as their visits
      "oas:EnumValue /components/schemas/Limit/enum/0 response",
      "oas:EnumValue /components/schemas/Limit/enum/1 response",
      "oas:EnumValue /components/schemas/Limit/enum/0 -",
      "oas:EnumValue /components/schemas/Limit/enum/1 -",
    ])
  })
})

describe("scoped collectors", () => {
  it("keep one state per owner node, finalized once per state in creation order", () => {
    const reports: string[] = []
    runRules(
      [
        defineRule<Set<string>>({
          id: "step-id-unique",
          severity: "error",
          scope: "arazzo:Workflow",
          kinds: ["arazzo:Step"],
          create: () => new Set<string>(),
          visit: (node, ctx: RuleContext<Set<string>>) => {
            const id = (node.value as { stepId: string }).stepId
            if (ctx.state.has(id)) reports.push(`duplicate ${id} ${at(node)}`)
            ctx.state.add(id)
          },
          finalize: (ctx) => void reports.push(`finalize ${[...ctx.state].join(",")}`),
        }),
      ],
      arazzo,
    )
    expect(reports).toEqual(["duplicate a /workflows/0/steps/1", "finalize a", "finalize a"])
  })

  it("give the document's state outside the walk", () => {
    const states: unknown[] = []
    const rule = {
      ...treeRule(defineRule({ id: "s", severity: "hint", scope: "arazzo:Workflow", create: () => "outside" })),
      start: (ctx: RuleContext) => void states.push(ctx.state),
    }
    runRules([rule], arazzo)
    expect(states).toEqual(["outside"])
  })

  it("give the nodes outside every owner one state, and let a visit replace its owner's state", () => {
    const seen: string[] = []
    runRules(
      [
        defineRule<number>({
          id: "count",
          severity: "hint",
          scope: "arazzo:Workflow",
          kinds: ["arazzo:Info", "arazzo:Workflow", "arazzo:Step"],
          create: () => 0,
          visit: (_node, ctx: RuleContext<number>) => {
            ctx.state = ctx.state + 1
          },
          leave: (node, ctx: RuleContext<number>) => void seen.push(`${node.kind} ${ctx.state}`),
          finalize: (ctx) => void seen.push(`total ${ctx.state}`),
        }),
      ],
      arazzo,
    )
    expect(seen).toEqual([
      "arazzo:Info 1",
      "arazzo:Step 2",
      "arazzo:Step 3",
      "arazzo:Workflow 3",
      "arazzo:Step 2",
      "arazzo:Workflow 2",
      "total 1",
      "total 3",
      "total 2",
    ])
  })
})
