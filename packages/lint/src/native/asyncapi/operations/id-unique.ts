// `operation-id-unique` for AsyncAPI 2.x: an `operationId` is unique among all operations of the API (§ Operation
// Object: "The id MUST be unique among all operations described in the API"). The publish and subscribe operations of
// the root channels and of `components.channels` are read where they are written, so an operation reached by
// several references counts once. In 3.x the operations are the keys of a map, unique by construction.

import { isPlainObject, type JsonPath } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { inlineMembers } from "../references.ts"

const ACTIONS = ["publish", "subscribe"] as const

/** One written operationId. */
interface IdSite {
  readonly id: string
  readonly channel: string
  readonly path: JsonPath
}

const idSites = (root: unknown): IdSite[] =>
  [["channels"], ["components", "channels"]].flatMap((container) =>
    inlineMembers(root, container).flatMap(([channel, item]) =>
      ACTIONS.flatMap((action) => {
        const operation = item[action]
        const id = isPlainObject(operation) ? operation["operationId"] : undefined
        return typeof id === "string" ? [{ id, channel, path: [...container, channel, action, "operationId"] }] : []
      }),
    ),
  )

export const operationIdUnique = defineNativeRule({
  id: "operation-id-unique",
  category: "spec",
  families: ["asyncapi"],
  versions: ["async2"],
  recommended: true,
  summary: "Every operationId is unique in the document",
  rule: {
    messages: { duplicate: "Operation ID {id} is not unique; also used in channel {channel}" },
    paths: {
      asyncapi: {
        visit(node, ctx) {
          const first = new Map<string, IdSite>()
          for (const site of idSites(node.value)) {
            const earlier = first.get(site.id)
            if (earlier === undefined) first.set(site.id, site)
            else
              ctx.report({
                message: ctx.message("duplicate", { id: quote(site.id), channel: quote(earlier.channel) }),
                at: site.path,
              })
          }
        },
      },
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels:\n  users:\n    publish: { operationId: onUser }\n  orders:\n    subscribe: { operationId: onUser }\n",
      messages: ['Operation ID "onUser" is not unique; also used in channel "users"'],
    },
    {
      kind: "valid",
      document:
        "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels:\n  users:\n    publish: { operationId: onUser }\n  orders:\n    subscribe: { operationId: onOrder }\n",
    },
  ],
})
