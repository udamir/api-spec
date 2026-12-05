import type { JsonPath, ModelNode, NativeReport, NativeRuleContext } from "@aspec/lint-core"
import { describe, expect, it } from "vite-plus/test"
import { siteRule, SiteState } from "./sites.ts"

describe("site rules", () => {
  it("check each value once also at nodes the model package did not build", () => {
    const checked: JsonPath[] = []
    const reports: NativeReport[] = []
    const rule = siteRule({
      name: "t",
      kinds: ["oas:Schema"],
      families: ["openapi"],
      documentationUrl: "",
      xWebhooks: false,
      check: (site, _context, defer) => {
        checked.push(site.path)
        defer(() => site.report(["type"], `${site.version} ${String(site.value["type"])}`, { onKey: true }))
      },
    })
    const context = {
      report: (report: NativeReport) => reports.push(report),
      root: { openapi: "3.1.0" },
    } as unknown as NativeRuleContext
    const value = { type: "object" }
    const node = (path: JsonPath): ModelNode => ({ kind: "oas:Schema", value, path }) as unknown as ModelNode
    const state = rule.create?.() ?? new SiteState()
    rule.check?.(node(["a"]), context, state)
    rule.check?.(node(["b"]), context, state)
    rule.finalize?.(state, context)
    expect(checked).toEqual([["a"]])
    expect(reports).toEqual([{ message: "oas3_1 object", path: ["type"], onKey: true }])
  })
})
