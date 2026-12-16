// `operation-channel-declared` for AsyncAPI 3.x: an operation of the root Operations Object refers to a channel of the
// root Channels Object (§ Operation Object `channel`: it MUST point to a channel definition in the root Channels Object
// and MUST NOT point to one in the Components Object or anywhere else; an operation in the Components Object may
// point anywhere). A reference to another document is not checked (bundling makes it local or inlines it).

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { inlineMembers, localPath, refOf } from "../references.ts"

export const operationChannelDeclared = defineNativeRule({
  id: "operation-channel-declared",
  category: "spec",
  families: ["asyncapi"],
  versions: ["async3"],
  recommended: true,
  summary: "Operations of the root refer to channels of the root",
  rule: {
    messages: { outside: 'Operation {id} refers to a channel outside "channels"' },
    paths: {
      asyncapi: {
        visit(node, ctx) {
          for (const [id, operation] of inlineMembers(node.value, ["operations"])) {
            const ref = refOf(operation["channel"])
            const target = ref === undefined ? undefined : localPath(ref)
            if (target === undefined || (target.length === 2 && target[0] === "channels")) continue
            ctx.report({ message: ctx.message("outside", { id: quote(id) }), at: ["operations", id, "channel"] })
          }
        },
      },
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\noperations:\n  sendUser:\n    action: send\n    channel: { $ref: '#/components/channels/users' }\ncomponents:\n  channels:\n    users: { address: users }\n",
      messages: ['Operation "sendUser" refers to a channel outside "channels"'],
    },
    {
      kind: "valid",
      document:
        "asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\nchannels:\n  users: { address: users }\noperations:\n  sendUser:\n    action: send\n    channel: { $ref: '#/channels/users' }\n",
    },
  ],
})
