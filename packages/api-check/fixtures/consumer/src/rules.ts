// A third-party rule module: a kind rule with options and messages, a collector and a path rule, written against
// `@api-spec/lint/rule` only (design chapter 16 §16.4).

import { defineRule, type JsonPath } from "@api-spec/lint/rule"

export const summaryLength = defineRule({
  id: "consumer-summary-length",
  severity: "warn",
  description: "Operation summaries stay short.",
  kinds: ["Operation"],
  options: { defaults: { max: 20 } },
  visit(node, ctx) {
    const summary = node.prop("description")
    if (typeof summary === "string" && summary.length > ctx.options.max)
      ctx.report({ message: ctx.message("long", { max: ctx.options.max }), path: ["summary"] })
  },
  messages: { long: { native: "Summary is longer than {max} characters" } },
})

export const uniqueTags = defineRule({
  id: "consumer-unique-tags",
  severity: "error",
  kinds: ["Operation"],
  create: () => new Map<string, JsonPath[]>(),
  visit(node, ctx) {
    const tags: unknown = (node.value as { tags?: unknown }).tags
    if (!Array.isArray(tags)) return
    for (const tag of tags) {
      if (typeof tag !== "string") continue
      const paths = ctx.state.get(tag) ?? []
      paths.push(node.writtenPath)
      ctx.state.set(tag, paths)
    }
  },
  finalize(ctx) {
    for (const [tag, paths] of ctx.state)
      if (paths.length > 1) ctx.report({ at: paths[1] ?? [], message: `Tag "${tag}" is used by ${paths.length} operations` })
  },
})

export const serverUrls = defineRule({
  id: "consumer-server-urls",
  severity: "info",
  paths: {
    openapi: {
      "/servers": { "/*": { "/url": { visit: (node, ctx) => void (node.value === "" && ctx.report({ message: "Empty server URL" })) } } },
    },
  },
})
