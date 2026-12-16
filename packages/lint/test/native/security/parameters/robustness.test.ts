import { describe, expect, it } from "vite-plus/test"
import { noCredentialInUrl } from "../../../../src/native/security/parameters/credential.ts"
import { idOpaque } from "../../../../src/native/security/parameters/id-opaque.ts"
import { urlInput } from "../../../../src/native/security/parameters/url-input.ts"
import { lintWith } from "../../support/lint-with.ts"
import { OK, oas3 } from "../documents.ts"

describe("security parameters on a large document", () => {
  it("report nothing on many safe parameters", async () => {
    const parameters = Array.from({ length: 50 }, (_, index) => ({
      name: `filter${index}Id`,
      in: "query",
      schema: { type: "string", format: "uuid" },
    }))
    const paths: Record<string, unknown> = {}
    for (let index = 0; index < 500; index += 1)
      paths[`/items${index}`] = { get: { parameters, responses: { "200": OK } } }
    const text = oas3("3.1.0", { paths })
    for (const spec of [noCredentialInUrl, idOpaque, urlInput]) expect(await lintWith(spec, text)).toEqual([])
  })
})
