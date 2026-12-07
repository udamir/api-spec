import type { ExampleValidator } from "@api-spec/jv/examples"
import type { NodeView, Report, RuleContext } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { portBelow } from "../../../src/rules/native/vendor-facet-tree.ts"

const context = (reports: Report[]): RuleContext => ({
  options: { a: 1 },
  state: 0,
  profile: "redocly",
  report: (report) => reports.push(report),
  message: (id) => `message ${id}`,
  sourceDocument: (url) => `document ${url}`,
  examples: (options) => ({ semantics: options.semantics }) as unknown as ExampleValidator,
})

const view = (path: string[]): NodeView => ({ path }) as unknown as NodeView

const report = (node: NodeView, c: RuleContext): void => {
  const examples = (c.examples({ semantics: "native" }) as unknown as { semantics: string }).semantics
  c.report({
    message: `${String(c.options["a"])} ${c.profile} ${c.message("m")} ${String(c.sourceDocument("u"))} ${examples}`,
  })
  c.state = Number(c.state) + 1
  expect(node).toBeDefined()
}

describe("portBelow", () => {
  it("drops the reports of every visitor and of finalize outside x-webhooks", () => {
    const reports: Report[] = []
    const ctx = context(reports)
    const paths = { openapi: { kinds: ["x"], visit: report, "/x-webhooks": { "/*": { visit: report } } } }
    Reflect.set(paths, "asyncapi", undefined)
    const port = portBelow({
      id: "r",
      severity: "warn",
      kinds: { "oas:Operation": report },
      visit: report,
      ref: report,
      paths,
      finalize: (c) => {
        c.report({ message: "root" })
        c.report({ message: "facet", path: ["x-webhooks", "a"] })
        c.report({ message: "at", at: ["x-webhooks"] })
      },
    })
    const inside = view(["x-webhooks", "h"])
    const outside = view(["paths", "/a"])
    const kinds = port.kinds as Readonly<Record<string, (node: NodeView, ctx: RuleContext) => void>>
    for (const node of [inside, outside]) {
      kinds["oas:Operation"]?.(node, ctx)
      port.visit?.(node, ctx)
      port.ref?.(node, ctx)
      port.paths?.openapi?.visit?.(node, ctx)
      port.paths?.openapi?.["/x-webhooks"]?.["/*"]?.visit?.(node, ctx)
    }
    port.finalize?.(ctx)
    expect(reports.map((item) => item.message)).toEqual([
      ...Array.from({ length: 5 }, () => "1 redocly message m document u native"),
      "facet",
      "at",
    ])
    expect(ctx.state).toBe(10)
    expect(port.paths?.openapi?.kinds).toEqual(["x"])
    expect(Object.keys(port.paths ?? {})).toEqual(["openapi"])
  })

  it("keeps a port without visitors as it is", () => {
    const port = portBelow({ id: "r", severity: "warn", kinds: ["oas:Operation"] })
    expect(port).toEqual({ id: "r", severity: "warn", kinds: ["oas:Operation"] })
  })
})
