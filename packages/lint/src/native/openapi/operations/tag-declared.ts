// `operation-tag-declared`: every tag an operation names is declared in the document's top-level `tags` (OpenAPI
// Object `tags`: "Tags used by the Operation Object … that are not declared MAY be organized randomly or based on the
// tools' logic"; declared tags carry the description and order documentation needs).

import { getProp, type NodeView, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { captureRoot, createRootState, type RootState } from "../../common/support/root.ts"
import { pathsDocument } from "../support/operation.ts"

/** The names the top-level tags declare. */
const declaredTags = (root: unknown): Set<unknown> => {
  const tags = getProp(root, "tags")
  return new Set(Array.isArray(tags) ? tags.map((tag) => getProp(tag, "name")) : [])
}

const visit = (node: NodeView, ctx: RuleContext<RootState>): void => {
  const tags = getProp(node.value, "tags")
  if (!Array.isArray(tags)) return
  const declared = declaredTags(ctx.state.root)
  for (const [index, tag] of tags.entries())
    if (typeof tag === "string" && !declared.has(tag))
      ctx.report({ message: ctx.message("undeclared", { tag: quote(tag) }), path: ["tags", index] })
}

export const operationTagDeclared = defineNativeRule<RootState>({
  id: "operation-tag-declared",
  category: "docs",
  families: ["openapi"],
  recommended: true,
  summary: "Every tag an operation names is declared in the top-level tags",
  rule: {
    messages: { undeclared: 'Tag {tag} is not defined in the root "tags"' },
    create: createRootState,
    kinds: { Api: captureRoot, "oas:Operation": visit },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument("  /pets:\n    get: { tags: [pets], responses: {} }\n"),
      messages: ['Tag "pets" is not defined in the root "tags"'],
    },
    {
      kind: "valid",
      document: pathsDocument(
        "  /pets:\n    get: { tags: [pets], responses: {} }\n",
        "3.1.0",
        "tags: [{ name: pets }]\n",
      ),
    },
  ],
})
