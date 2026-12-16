// `channel-parameter-declared`: every channel address expression (`{name}`) has a parameter of that name in the
// channel's `parameters` (AsyncAPI 2.x § Channels Object and Parameters Object; 3.x § Channel Object `address` and
// `parameters`: the parameter keys MUST match the expressions of the address).

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { templateVariables } from "../../shared/paths/index.ts"
import { declaredParameters } from "./parameters.ts"
import { channelPaths, channelSite } from "./sites.ts"

export const channelParameterDeclared = defineNativeRule({
  id: "channel-parameter-declared",
  category: "spec",
  families: ["asyncapi"],
  recommended: true,
  summary: "Every expression of a channel address has a parameter",
  rule: {
    messages: { undeclared: "Channel {address} has no parameter {name}" },
    paths: {
      asyncapi: channelPaths((node, ctx) => {
        const site = channelSite(node)
        const declared = site === undefined ? undefined : declaredParameters(site.channel)
        if (site === undefined || declared === undefined) return
        const seen = new Set<string>()
        for (const name of templateVariables(site.address)) {
          if (declared.includes(name) || seen.has(name)) continue
          seen.add(name)
          ctx.report({
            message: ctx.message("undeclared", { address: quote(site.address), name: quote(name) }),
            path: [...site.at],
          })
        }
      }),
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\nchannels:\n  userSignedUp:\n    address: user/{userId}/signedup\n",
      messages: ['Channel "user/{userId}/signedup" has no parameter "userId"'],
    },
    {
      kind: "valid",
      document:
        "asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\nchannels:\n  userSignedUp:\n    address: user/{userId}/signedup\n    parameters:\n      userId: {}\n",
    },
  ],
})
