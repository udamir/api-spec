// `operation-message-in-channel` for AsyncAPI 3.x: the messages an operation lists are messages of its channel
// (§ Operation Object `messages`: a subset of the messages defined in the channel referenced in this operation, never
// pointers into the Components Object or anywhere else), and the same for an Operation Reply Object and its channel
// (§ Operation Reply Object `messages`). Each listed `$ref` names `<channel>/messages/<key>`, where `<channel>` is the
// channel reference or a path its references lead through, and `<key>` is a message of the channel it ends at.
// Operations and replies are read where they are written (root and components); a channel or message reference to
// another document, a channel that does not resolve and a reply without a channel are not checked.

import { isPlainObject, type JsonObject, type JsonPath, type NodeView, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { follow, inlineMembers, localPath, refOf } from "../references.ts"

/** An operation or a reply: its `channel` and `messages`, and where it is written. */
interface Holder {
  readonly value: JsonObject
  readonly path: JsonPath
}

const holders = (root: unknown): Holder[] => {
  const found: Holder[] = []
  for (const container of [["operations"], ["components", "operations"]])
    for (const [key, operation] of inlineMembers(root, container)) {
      found.push({ value: operation, path: [...container, key] })
      const reply = operation["reply"]
      if (isPlainObject(reply) && refOf(reply) === undefined)
        found.push({ value: reply, path: [...container, key, "reply"] })
    }
  for (const [key, reply] of inlineMembers(root, ["components", "replies"]))
    found.push({ value: reply, path: ["components", "replies", key] })
  return found
}

const startsWith = (path: JsonPath, prefix: JsonPath): boolean =>
  prefix.length <= path.length && prefix.every((segment, index) => String(segment) === String(path[index]))

/** True when a message reference names a message of the channel reached through these paths. */
const inChannel = (target: JsonPath, paths: readonly JsonPath[], messages: JsonObject): boolean =>
  paths.some(
    (path) =>
      target.length === path.length + 2 &&
      startsWith(target, path) &&
      target[path.length] === "messages" &&
      Object.hasOwn(messages, String(target[path.length + 1])),
  )

/** The channel a holder refers to: its reference path and where its references lead; undefined when unchecked. */
const channelOf = (
  root: unknown,
  holder: Holder,
): { readonly path: JsonPath; readonly paths: readonly JsonPath[]; readonly messages: JsonObject } | undefined => {
  const ref = refOf(holder.value["channel"])
  const path = ref === undefined ? undefined : localPath(ref)
  if (path === undefined || path.length === 0) return undefined
  const channel = follow(root, path)
  const messages = channel.value?.["messages"] ?? {}
  const readable = channel.value !== undefined && isPlainObject(messages) && refOf(messages) === undefined
  return readable ? { path, paths: channel.paths, messages } : undefined
}

const checkHolder = (root: unknown, holder: Holder, ctx: RuleContext): void => {
  const listed = holder.value["messages"]
  const channel = Array.isArray(listed) ? channelOf(root, holder) : undefined
  if (channel === undefined || !Array.isArray(listed)) return
  for (const [index, item] of listed.entries()) {
    const ref = refOf(item)
    const target = ref === undefined ? undefined : localPath(ref)
    if (ref === undefined || target === undefined || inChannel(target, channel.paths, channel.messages)) continue
    ctx.report({
      message: ctx.message("foreign", { ref: quote(ref), channel: quote(String(channel.path.at(-1))) }),
      at: [...holder.path, "messages", index],
    })
  }
}

export const operationMessageInChannel = defineNativeRule({
  id: "operation-message-in-channel",
  category: "spec",
  families: ["asyncapi"],
  versions: ["async3"],
  recommended: true,
  summary: "Operations list only messages of their channel",
  rule: {
    messages: { foreign: "Message {ref} is not a message of channel {channel}" },
    paths: {
      asyncapi: {
        visit(node: NodeView, ctx) {
          for (const holder of holders(node.value)) checkHolder(node.value, holder, ctx)
        },
      },
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\nchannels:\n  users:\n    address: users\n    messages:\n      userSignedUp: { $ref: '#/components/messages/userSignedUp' }\noperations:\n  sendUser:\n    action: send\n    channel: { $ref: '#/channels/users' }\n    messages:\n      - $ref: '#/components/messages/userSignedUp'\ncomponents:\n  messages:\n    userSignedUp: { payload: { type: string } }\n",
      messages: ['Message "#/components/messages/userSignedUp" is not a message of channel "users"'],
    },
    {
      kind: "valid",
      document:
        "asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\nchannels:\n  users:\n    address: users\n    messages:\n      userSignedUp: { $ref: '#/components/messages/userSignedUp' }\noperations:\n  sendUser:\n    action: send\n    channel: { $ref: '#/channels/users' }\n    messages:\n      - $ref: '#/channels/users/messages/userSignedUp'\ncomponents:\n  messages:\n    userSignedUp: { payload: { type: string } }\n",
    },
  ],
})
