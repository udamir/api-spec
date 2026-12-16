// `markdown-safe`: description fields hold no Markdown that runs script code once rendered (description fields are
// CommonMark, which passes raw HTML through: "Tooling MAY choose to ignore some CommonMark or extension features to
// address security concerns"). Checked: the `description` member of every object the kind tree knows (not members of
// example values), each problem once per description.

import { type NodeView, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { unsafeMarkdown, type UnsafeMarkdown } from "../../shared/markdown.ts"

/** How the message names what the Markdown can execute. */
const what = (problem: UnsafeMarkdown): string => {
  switch (problem.kind) {
    case "script":
      return 'a "<script>" element'
    case "handler":
      return `the event handler attribute ${quote(problem.name)}`
    case "url":
      return `a "javascript:" URL in ${quote(problem.name)}`
  }
}

/** Kinds whose values are data (examples, defaults, enum values), not objects of the specification. */
const DATA = /:(?:ExampleValue|DefaultValue|EnumValue)$/

/** True for the `description` member of an object of the kind tree (its nearest kind node is its container). */
const isDescriptionField = (node: NodeView): boolean => {
  const parent = node.parent()
  return (
    typeof node.value === "string" &&
    parent !== undefined &&
    parent.path.length === node.path.length - 1 &&
    !DATA.test(parent.kind)
  )
}

const visit = (node: NodeView, ctx: RuleContext): void => {
  if (!isDescriptionField(node)) return
  for (const text of new Set(unsafeMarkdown(String(node.value)).map(what)))
    ctx.report({ message: ctx.message("unsafe", { what: text }) })
}

const tree = { "/**": { "/description": { visit } } }

export const markdownSafe = defineNativeRule({
  id: "markdown-safe",
  category: "security",
  families: ["openapi", "asyncapi"],
  recommended: true,
  summary: "Descriptions hold no Markdown that runs script code once rendered",
  rule: {
    messages: { unsafe: "Description contains {what}, which renderers may execute" },
    paths: { openapi: tree, asyncapi: tree },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo:\n  title: t\n  version: '1'\n  description: 'Pets <script>alert(1)</script>'\npaths: {}\n",
      messages: ['Description contains a "<script>" element, which renderers may execute'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo:\n  title: t\n  version: '1'\n  description: 'Pets, see [docs](https://example.com)'\npaths: {}\n",
    },
  ],
})
