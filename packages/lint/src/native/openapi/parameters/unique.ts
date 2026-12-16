// `parameter-unique`: a `parameters` list holds each parameter once (Path Item and Operation Object `parameters`: "The
// list MUST NOT include duplicated parameters. A unique parameter is defined by a combination of a name and
// location"). Each list is checked on its own: an operation's parameter that overrides the path item's is no
// duplicate. Referenced parameters are read at their target; each later duplicate is reported.

import type { NodeView, RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { captureRoot, createRootState, type RootState } from "../../common/support/root.ts"
import { parameterItems, pathsDocument } from "../support/operation.ts"

const visit = (node: NodeView, ctx: RuleContext<RootState>): void => {
  const seen = new Set<string>()
  for (const item of parameterItems(ctx.state.root, node.value, node.writtenPath)) {
    if (typeof item.name !== "string" || typeof item.in !== "string") continue
    const key = `${item.in} ${item.name}`
    if (seen.has(key))
      ctx.report({ message: ctx.message("duplicate", { name: quote(item.name), in: quote(item.in) }), at: item.at })
    seen.add(key)
  }
}

export const parameterUnique = defineNativeRule<RootState>({
  id: "parameter-unique",
  category: "spec",
  families: ["openapi"],
  recommended: true,
  summary: "A parameters list holds each parameter, by name and location, once",
  rule: {
    messages: { duplicate: "Parameter {name} in {in} is not unique" },
    create: createRootState,
    kinds: { Api: captureRoot, "oas:PathItem": visit, "oas:Operation": visit },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument(
        "  /pets:\n    get:\n      parameters: [{ name: q, in: query }, { name: q, in: query }]\n      responses: {}\n",
      ),
      messages: ['Parameter "q" in "query" is not unique'],
    },
    {
      kind: "valid",
      document: pathsDocument(
        "  /pets:\n    get:\n      parameters: [{ name: q, in: query }, { name: q, in: header }]\n      responses: {}\n",
      ),
    },
  ],
})
