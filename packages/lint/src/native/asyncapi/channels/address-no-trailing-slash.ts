// `channel-address-no-trailing-slash`: a channel address does not end with "/" (an address of "/" alone is the root
// and not reported): `a/b/` and `a/b` name different channels to most brokers and read as the same one to people.

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { channelPaths, channelSite } from "./sites.ts"

export const channelAddressNoTrailingSlash = defineNativeRule({
  id: "channel-address-no-trailing-slash",
  category: "design",
  families: ["asyncapi"],
  recommended: true,
  summary: "Channel addresses do not end with a slash",
  rule: {
    messages: { slash: 'Channel {address} ends with "/"' },
    paths: {
      asyncapi: channelPaths((node, ctx) => {
        const site = channelSite(node)
        if (site !== undefined && site.address.length > 1 && site.address.endsWith("/"))
          ctx.report({ message: ctx.message("slash", { address: quote(site.address) }), path: [...site.at] })
      }),
    },
  },
  examples: [
    {
      kind: "invalid",
      document: "asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\nchannels:\n  users:\n    address: users/\n",
      messages: ['Channel "users/" ends with "/"'],
    },
    {
      kind: "valid",
      document: "asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\nchannels:\n  users:\n    address: users\n",
    },
  ],
})
