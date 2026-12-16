// `operation-description` for AsyncAPI: every operation has a description (§ Operation Object `description`), its own
// or one an operation trait gives it (§ Operation Trait Object: traits are merged into the operation). Operations are
// read where they are written: 2.x the publish and subscribe operations of the root channels and of
// `components.channels`, named by `operationId` or by action and channel; 3.x the root and component operations, named
// by key. An empty or blank description counts as none.

import { getPath, isPlainObject, type JsonObject, type JsonPath } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { follow, inlineMembers } from "../references.ts"

/** One written operation and how the message names it. */
interface OperationSite {
  readonly operation: JsonObject
  readonly path: JsonPath
  readonly name: string
}

const operations2 = (root: unknown): OperationSite[] =>
  [["channels"], ["components", "channels"]].flatMap((container) =>
    inlineMembers(root, container).flatMap(([channel, item]) =>
      ["publish", "subscribe"].flatMap((action): OperationSite[] => {
        const operation = item[action]
        if (!isPlainObject(operation)) return []
        const id = operation["operationId"]
        const name = typeof id === "string" ? quote(id) : `${quote(action)} of channel ${quote(channel)}`
        return [{ operation, path: [...container, channel, action], name }]
      }),
    ),
  )

const operations3 = (root: unknown): OperationSite[] =>
  [["operations"], ["components", "operations"]].flatMap((container) =>
    inlineMembers(root, container).map(([key, operation]) => ({
      operation,
      path: [...container, key],
      name: quote(key),
    })),
  )

const described = (value: JsonObject | undefined): boolean => {
  const description = value?.["description"]
  return typeof description === "string" && description.trim() !== ""
}

/** True when the operation or one of its traits (references followed) has a description. */
const hasDescription = (root: unknown, site: OperationSite): boolean => {
  if (described(site.operation)) return true
  const traits = getPath(site.operation, ["traits"])
  if (!Array.isArray(traits)) return false
  return traits.some((_trait, index) => described(follow(root, [...site.path, "traits", index]).value))
}

export const operationDescription = defineNativeRule({
  id: "operation-description",
  category: "docs",
  families: ["asyncapi"],
  recommended: false,
  summary: "Every operation has a description",
  rule: {
    messages: { missing: 'Operation {name} has no "description"' },
    paths: {
      asyncapi: {
        visit(node, ctx) {
          const sites = node.version === "async2" ? operations2(node.value) : operations3(node.value)
          for (const site of sites)
            if (!hasDescription(node.value, site))
              ctx.report({ message: ctx.message("missing", { name: site.name }), at: site.path })
        },
      },
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\nchannels:\n  users: { address: users }\noperations:\n  sendUser:\n    action: send\n    channel: { $ref: '#/channels/users' }\n",
      messages: ['Operation "sendUser" has no "description"'],
    },
    {
      kind: "invalid",
      document:
        "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels:\n  users:\n    publish: { message: {} }\n",
      messages: ['Operation "publish" of channel "users" has no "description"'],
    },
    {
      kind: "valid",
      document:
        "asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\nchannels:\n  users: { address: users }\noperations:\n  sendUser:\n    action: send\n    description: Sends a user\n    channel: { $ref: '#/channels/users' }\n",
    },
  ],
})
