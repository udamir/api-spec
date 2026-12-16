// server-protocol-secure: AsyncAPI servers use an encrypted protocol. A Server Object's `protocol` names the transport;
// the protocols below send messages in clear text and have an encrypted counterpart (http/https, ws/wss, amqp/amqps,
// mqtt/secure-mqtt, kafka/kafka-secure, stomp/stomps). With the option `allowLocal`, servers on the local machine
// (AsyncAPI 2.x `url`, 3.x `host`) are not reported.

import { getString } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { isLocalHost } from "../support/urls.ts"

const UNENCRYPTED: ReadonlySet<string> = new Set(["amqp", "http", "kafka", "mqtt", "mqtt5", "stomp", "ws"])

export const serverProtocolSecure = defineNativeRule<undefined, { allowLocal: boolean }>({
  id: "server-protocol-secure",
  category: "security",
  families: ["asyncapi"],
  recommended: false,
  pack: "security",
  summary: "Servers use an encrypted protocol",
  options: {
    allowLocal: {
      type: "boolean",
      default: false,
      summary: "Servers on localhost, 127.0.0.1 or [::1] are not reported",
    },
  },
  rule: {
    messages: { insecure: "Server {name} uses the unencrypted protocol {protocol}" },
    kinds: ["asyncapi:Server"],
    visit(node, ctx) {
      const protocol = getString(node.value, "protocol")
      if (protocol === undefined || !UNENCRYPTED.has(protocol.toLowerCase())) return
      const host = getString(node.value, "host") ?? getString(node.value, "url") ?? ""
      if (ctx.options.allowLocal && isLocalHost(host)) return
      const args = { name: quote(node.prop("name")), protocol: quote(protocol) }
      ctx.report({ message: ctx.message("insecure", args), path: ["protocol"] })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\nservers:\n  production: { host: 'broker.example.com:1883', protocol: mqtt }\n",
      messages: ['Server "production" uses the unencrypted protocol "mqtt"'],
    },
    {
      kind: "valid",
      document:
        "asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\nservers:\n  production: { host: 'broker.example.com:8883', protocol: secure-mqtt }\n",
    },
    {
      kind: "valid",
      options: { allowLocal: true },
      document:
        "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nservers:\n  local: { url: 'localhost:1883', protocol: mqtt }\nchannels: {}\n",
    },
  ],
})
