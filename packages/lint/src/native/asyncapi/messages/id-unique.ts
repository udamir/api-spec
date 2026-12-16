// `message-id-unique` for AsyncAPI 2.x: a `messageId` is unique among all messages of the API (§ Message Object
// `messageId`: "The id MUST be unique among all messages described in the API", 2.4 and later). Messages are read
// where they are written: the message of each publish and subscribe operation (or each item of its `oneOf`) of the
// root channels and of `components.channels`, and `components.messages`; a message reached by several references counts
// once. In 3.x messages are the keys of maps, unique by construction, and `messageId` no longer exists.

import { getPath, isPlainObject, type JsonObject, type JsonPath } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { inlineMembers, refOf } from "../references.ts"

/** One written message and the place a message names it by. */
interface MessageSite {
  readonly message: JsonObject
  readonly path: JsonPath
  readonly place: string
}

const inline = (value: unknown): value is JsonObject => isPlainObject(value) && refOf(value) === undefined

/** The messages of one operation: its message, or the items of the message's `oneOf`. */
const operationMessages = (operation: unknown, path: JsonPath, place: string): MessageSite[] => {
  const message = getPath(operation, ["message"])
  if (!inline(message)) return []
  const items = message["oneOf"]
  if (!Array.isArray(items)) return [{ message, path: [...path, "message"], place }]
  return items.flatMap((item, index) =>
    inline(item) ? [{ message: item, path: [...path, "message", "oneOf", index], place }] : [],
  )
}

const messageSites = (root: unknown): MessageSite[] => [
  ...[["channels"], ["components", "channels"]].flatMap((container) =>
    inlineMembers(root, container).flatMap(([channel, item]) =>
      ["publish", "subscribe"].flatMap((action) =>
        operationMessages(item[action], [...container, channel, action], `channel ${quote(channel)}`),
      ),
    ),
  ),
  ...inlineMembers(root, ["components", "messages"]).map(([name, message]) => ({
    message,
    path: ["components", "messages", name],
    place: `component ${quote(name)}`,
  })),
]

export const messageIdUnique = defineNativeRule({
  id: "message-id-unique",
  category: "spec",
  families: ["asyncapi"],
  versions: ["async2"],
  recommended: true,
  summary: "Message IDs are unique",
  rule: {
    messages: { duplicate: "Message ID {id} is not unique; also used by the message of {place}" },
    paths: {
      asyncapi: {
        visit(node, ctx) {
          const first = new Map<string, MessageSite>()
          for (const site of messageSites(node.value)) {
            const id = site.message["messageId"]
            if (typeof id !== "string") continue
            const earlier = first.get(id)
            if (earlier === undefined) first.set(id, site)
            else
              ctx.report({
                message: ctx.message("duplicate", { id: quote(id), place: earlier.place }),
                at: [...site.path, "messageId"],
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
        "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels:\n  users:\n    publish:\n      message: { messageId: user, payload: { type: string } }\ncomponents:\n  messages:\n    User: { messageId: user, payload: { type: string } }\n",
      messages: ['Message ID "user" is not unique; also used by the message of channel "users"'],
    },
    {
      kind: "valid",
      document:
        "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels:\n  users:\n    publish:\n      message: { $ref: '#/components/messages/User' }\ncomponents:\n  messages:\n    User: { messageId: user, payload: { type: string } }\n",
    },
  ],
})
