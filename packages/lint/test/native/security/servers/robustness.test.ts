import { describe, expect, it } from "vite-plus/test"
import { serverProtocolSecure } from "../../../../src/native/security/servers/protocol-secure.ts"
import { serverUrlHttps } from "../../../../src/native/security/servers/url-https.ts"
import { lintWith } from "../../support/lint-with.ts"
import { asyncapi, oas3, operation } from "../documents.ts"

describe("security servers on a large document", () => {
  it("report nothing on many encrypted servers", async () => {
    const servers = Array.from({ length: 2000 }, (_, index) => ({
      url: `https://api${index}.example.com/{v}`,
      variables: { v: { default: "v1" } },
    }))
    const paths: Record<string, unknown> = {}
    for (let index = 0; index < 500; index += 1) paths[`/p${index}`] = { servers, get: operation({ servers }) }
    expect(await lintWith(serverUrlHttps, oas3("3.1.0", { servers, paths }))).toEqual([])
    const brokers: Record<string, unknown> = {}
    for (let index = 0; index < 2000; index += 1)
      brokers[`broker${index}`] = { host: `b${index}.example.com:8883`, protocol: "secure-mqtt" }
    expect(
      await lintWith(serverProtocolSecure, asyncapi("3.0.0", { servers: brokers }), { family: "asyncapi" }),
    ).toEqual([])
  })
})
