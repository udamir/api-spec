import { describe, expect, it } from "vite-plus/test"
import { serverUrlNoTrailingSlash } from "../../../../src/native/openapi/servers/url-no-trailing-slash.ts"
import { serverUrlNotExample } from "../../../../src/native/openapi/servers/url-not-example.ts"
import { serverUrlPresent } from "../../../../src/native/openapi/servers/url-present.ts"
import { serverDocument } from "../../../../src/native/openapi/servers/url.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

describe("server rules", () => {
  it("behave as their examples say", async () => {
    for (const rule of [serverUrlPresent, serverUrlNoTrailingSlash, serverUrlNotExample]) await expectExamples(rule)
  })

  it("read hosts after credentials and ports, accept the root URL", async () => {
    for (const url of ["http://user@example.org:8080/v1", "https://api.example", "//example.net"])
      expect(await lintWith(serverUrlNotExample, serverDocument(url))).toHaveLength(1)
    for (const url of ["/", "https://example.company.io", "/v1"])
      expect(await lintWith(serverUrlNotExample, serverDocument(url))).toEqual([])
    expect(await lintWith(serverUrlNoTrailingSlash, serverDocument("/"))).toEqual([])
    const noUrl = "openapi: 3.0.3\ninfo: { title: t, version: '1' }\npaths: {}\nservers: [{ url: 1 }]\n"
    expect(await lintWith(serverUrlNoTrailingSlash, noUrl)).toEqual([])
    expect(await lintWith(serverUrlPresent, noUrl)).toEqual([])
    expect(await lintWith(serverUrlPresent, noUrl.replace("[{ url: 1 }]", "[]"))).toHaveLength(1)
  })
})
