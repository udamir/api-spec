// `tag-name-unique`: the tags of the API's tag list have distinct names (OpenAPI Object `tags`: "Each tag name in the
// list MUST be unique"; AsyncAPI 2 Object `tags` and AsyncAPI 3 Info Object `tags`: "Each tag name in the list MUST be
// unique"). Each later tag with a name already listed is reported; list items that are local references are read at
// their target.

import { getProp, type JsonPath, type NodeView, type RuleContext } from "../../../core/index.ts"
import { notUnique } from "../../catalog/messages.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { resolveLocal } from "../support/resolve.ts"

const reportDuplicates = (ctx: RuleContext, root: unknown, items: unknown, list: JsonPath): void => {
  if (!Array.isArray(items)) return
  const names = new Set<string>()
  for (const [index, item] of items.entries()) {
    const name = getProp(resolveLocal(root, item), "name")
    if (typeof name !== "string") continue
    if (names.has(name)) ctx.report({ message: notUnique("Tag", name), at: [...list, index] })
    names.add(name)
  }
}

const visit = (node: NodeView, ctx: RuleContext): void => {
  const root = node.value
  reportDuplicates(ctx, root, getProp(root, "tags"), ["tags"])
  if (node.version === "async3") reportDuplicates(ctx, root, getProp(getProp(root, "info"), "tags"), ["info", "tags"])
}

export const tagNameUnique = defineNativeRule({
  id: "tag-name-unique",
  category: "spec",
  families: ["openapi", "asyncapi"],
  recommended: true,
  summary: "The tags of the API's tag list have distinct names",
  rule: { kinds: { Api: visit } },
  examples: [
    {
      kind: "invalid",
      document: "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ntags:\n  - name: pets\n  - name: pets\n",
      messages: ['Tag "pets" is not unique'],
    },
    {
      kind: "valid",
      document: "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ntags:\n  - name: pets\n  - name: users\n",
    },
  ],
})
