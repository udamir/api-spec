// `no-unsafe-markdown` as a tree rule (class L): the members of every object of the API the kind trees know, and under
// Redocly's `x-webhooks` vendor facet the objects of an OpenAPI 3.0 document's `x-webhooks` (visited at the document).
// The hottest rule of the group (every kind node): one visitor without allocation per visit, each object once over
// its kinds and scopes (`once`).

import { getProp, type NodeView, type RuleContext } from "@aspec/lint-core"
import { checkXWebhooks, MARKDOWN_KINDS, markdownOf, type Markdown } from "../markdown.ts"
import { lintsXWebhooks } from "../support.ts"
import { port, type Port } from "./support.ts"

type Visit = (node: NodeView, ctx: RuleContext) => void

const visitor =
  ({ members, checks }: Markdown): Visit =>
  (node, ctx) => {
    const value = node.value
    for (const member of members) {
      const text = getProp(value, member)
      if (typeof text !== "string") continue
      for (const check of checks)
        if (check.pattern.test(text)) ctx.report({ message: check.message(member), path: [member] })
    }
  }

export const noUnsafeMarkdown: Port = (request) => {
  const markdown = markdownOf(request)
  const visit = visitor(markdown)
  if (!lintsXWebhooks(request)) return port({ kinds: MARKDOWN_KINDS, visit })
  const kinds: Record<string, Visit> = {}
  for (const kind of MARKDOWN_KINDS) kinds[kind] = visit
  kinds["oas:Document"] = (node, ctx) => {
    visit(node, ctx)
    checkXWebhooks(node.value, markdown, (message, path) => ctx.report({ message, path }))
  }
  return port({ kinds })
}
