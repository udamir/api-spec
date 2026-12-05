import type { NativeReport, NativeRuleContext } from "@aspec/lint-core"
import { describe, expect, it } from "vite-plus/test"
import { openapi } from "../../../test/native-api-support.ts"
import { withXWebhooks, xWebhooksModel } from "./x-webhooks.ts"

describe("Redocly's x-webhooks facet", () => {
  const doc = openapi("3.0.3", {
    "x-webhooks": { hook: { post: { parameters: [{ $ref: "#/components/parameters/P" }] } } },
    components: { parameters: { P: { name: "p", in: "query" } } },
  })

  it("replays a body on the webhooks with places, `from` and related places at the document's paths", () => {
    const reports: NativeReport[] = []
    const kinds: number[] = []
    const body = withXWebhooks({
      on: ["oas:Parameter"],
      check: (node, context) => {
        kinds.push(context.nodes("oas:Parameter").length, context.nodes("oas:Components").length)
        context.report({
          message: "m",
          path: ["name"],
          from: { at: node, path: ["in"] },
          related: [{ path: ["x"] }, { at: node }],
        })
        context.report({ message: "at", at: node })
      },
    })
    const context = {
      report: (report: NativeReport) => reports.push(report),
      root: doc,
    } as unknown as NativeRuleContext
    body.finalize?.(undefined, context)
    expect(kinds).toEqual([1, 0])
    expect(reports).toEqual([
      {
        message: "m",
        path: ["components", "parameters", "P", "name"],
        from: { path: ["components", "parameters", "P", "in"] },
        related: [{ path: ["components", "parameters", "P", "x"] }, { path: ["components", "parameters", "P"] }],
      },
      { message: "at", path: ["components", "parameters", "P"] },
    ])
  })

  it("builds the webhooks' model once per bundle, none without `x-webhooks` or outside 3.0", () => {
    expect(xWebhooksModel(doc)).toBe(xWebhooksModel(doc))
    expect(xWebhooksModel(openapi("3.1.0", { "x-webhooks": {} }))).toBeUndefined()
    expect(xWebhooksModel(openapi("3.0.3"))).toBeUndefined()
    expect(xWebhooksModel("text")).toBeUndefined()
  })
})
