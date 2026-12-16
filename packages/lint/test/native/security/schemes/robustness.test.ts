import { describe, expect, it } from "vite-plus/test"
import { schemeNoHttpBasic } from "../../../../src/native/security/schemes/http-basic.ts"
import { schemeNoKeyInQuery } from "../../../../src/native/security/schemes/key-in-query.ts"
import { oauthNoImplicit, oauthNoPassword } from "../../../../src/native/security/schemes/oauth-flows.ts"
import { schemeUrlsHttps } from "../../../../src/native/security/schemes/urls-https.ts"
import { lintWith } from "../../support/lint-with.ts"
import { oas3 } from "../documents.ts"

describe("security schemes on a large document", () => {
  it("report nothing on many safe schemes", async () => {
    const schemes: Record<string, unknown> = {}
    for (let index = 0; index < 1000; index += 1) {
      schemes[`bearer${index}`] = { type: "http", scheme: "bearer" }
      schemes[`key${index}`] = { type: "apiKey", name: `X-Key-${index}`, in: "header" }
      schemes[`oauth${index}`] = {
        type: "oauth2",
        flows: {
          authorizationCode: {
            authorizationUrl: "https://a.example.com/a",
            tokenUrl: "https://a.example.com/t",
            scopes: {},
          },
        },
      }
    }
    const text = oas3("3.1.0", { components: { securitySchemes: schemes } })
    for (const spec of [schemeNoHttpBasic, schemeNoKeyInQuery, schemeUrlsHttps, oauthNoImplicit, oauthNoPassword])
      expect(await lintWith(spec, text)).toEqual([])
  })
})
