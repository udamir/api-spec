// `channel-address-no-query`: a channel address has no query string (AsyncAPI 2.x § Channels Object and 3.x § Channel
// Object `address`: query parameters and fragments SHALL NOT be used; bindings define them).

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { channelPaths, channelSite } from "./sites.ts"

export const channelAddressNoQuery = defineNativeRule({
  id: "channel-address-no-query",
  category: "spec",
  families: ["asyncapi"],
  recommended: true,
  summary: "Channel addresses have no query string",
  rule: {
    messages: { query: "Channel {address} contains a query string" },
    paths: {
      asyncapi: channelPaths((node, ctx) => {
        const site = channelSite(node)
        if (site?.address.includes("?") === true)
          ctx.report({ message: ctx.message("query", { address: quote(site.address) }), path: [...site.at] })
      }),
    },
  },
  examples: [
    {
      kind: "invalid",
      document: "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels:\n  users?status=active: {}\n",
      messages: ['Channel "users?status=active" contains a query string'],
    },
    { kind: "valid", document: "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels:\n  users/active: {}\n" },
  ],
})
