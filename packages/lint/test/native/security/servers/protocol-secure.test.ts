import { describe, expect, it } from "vite-plus/test"
import { serverProtocolSecure } from "../../../../src/native/security/servers/protocol-secure.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { asyncapi } from "../documents.ts"

const insecure = (path: string, name: string, protocol: string) => ({
  code: "server-protocol-secure",
  message: `Server "${name}" uses the unencrypted protocol "${protocol}"`,
  path,
  severity: 0,
})

const family = "asyncapi" as const

describe("server-protocol-secure", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(serverProtocolSecure)
  })

  it.each(["2.0.0", "2.6.0"])("reports unencrypted protocols in AsyncAPI %s", async (version) => {
    const servers = {
      mqtt: { url: "broker.example.com:1883", protocol: "mqtt" },
      kafka: { url: "kafka.example.com:9092", protocol: "KAFKA" },
      secure: { url: "kafka.example.com:9093", protocol: "kafka-secure" },
      local: { url: "localhost:5672", protocol: "amqp" },
      unknown: { url: "x.example.com" },
    }
    expect(await lintWith(serverProtocolSecure, asyncapi(version, { servers }), { family })).toEqual([
      insecure("servers.kafka.protocol", "kafka", "KAFKA"),
      insecure("servers.local.protocol", "local", "amqp"),
      insecure("servers.mqtt.protocol", "mqtt", "mqtt"),
    ])
    expect(
      await lintWith(serverProtocolSecure, asyncapi(version, { servers }), { family, options: { allowLocal: true } }),
    ).toEqual([insecure("servers.kafka.protocol", "kafka", "KAFKA"), insecure("servers.mqtt.protocol", "mqtt", "mqtt")])
  })

  it.each(["3.0.0", "3.1.0"])("reports unencrypted protocols in AsyncAPI %s", async (version) => {
    const servers = {
      ws: { host: "events.example.com", protocol: "ws" },
      wss: { host: "events.example.com", protocol: "wss" },
      local: { host: "127.0.0.1:61613", protocol: "stomp" },
      loopback: { host: "[::1]:1883", protocol: "mqtt" },
      hostless: { protocol: "http" },
    }
    expect(
      await lintWith(serverProtocolSecure, asyncapi(version, { servers }), { family, options: { allowLocal: true } }),
    ).toEqual([insecure("servers.hostless.protocol", "hostless", "http"), insecure("servers.ws.protocol", "ws", "ws")])
    const secure = { wss: servers.wss, amqps: { host: "mq.example.com", protocol: "amqps" } }
    expect(await lintWith(serverProtocolSecure, asyncapi(version, { servers: secure }), { family })).toEqual([])
  })
})
