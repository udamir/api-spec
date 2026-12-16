// `channel-parameter-in-address`: every parameter of a channel names an expression of its address (AsyncAPI 2.x
// § Parameters Object: the key is the name of a parameter of the channel name; 3.x § Channel Object `parameters`: present
// only when the address holds channel address expressions, keys matching them).

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { templateVariables } from "../../shared/paths/index.ts"
import { declaredParameters } from "./parameters.ts"
import { channelPaths, channelSite } from "./sites.ts"

export const channelParameterInAddress = defineNativeRule({
  id: "channel-parameter-in-address",
  category: "spec",
  families: ["asyncapi"],
  recommended: true,
  summary: "Every channel parameter is an expression of the channel address",
  rule: {
    messages: { unused: "Parameter {name} does not appear in channel {address}" },
    paths: {
      asyncapi: channelPaths((node, ctx) => {
        const site = channelSite(node)
        const declared = site === undefined ? undefined : declaredParameters(site.channel)
        if (site === undefined || declared === undefined) return
        const variables = templateVariables(site.address)
        for (const name of declared)
          if (!variables.includes(name))
            ctx.report({
              message: ctx.message("unused", { address: quote(site.address), name: quote(name) }),
              path: ["parameters", name],
            })
      }),
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels:\n  user/signedup:\n    parameters:\n      userId: { schema: { type: string } }\n",
      messages: ['Parameter "userId" does not appear in channel "user/signedup"'],
    },
    {
      kind: "valid",
      document:
        "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels:\n  user/{userId}/signedup:\n    parameters:\n      userId: { schema: { type: string } }\n",
    },
  ],
})
