// A large, deeply nested valid document gives no result of any rule of the OpenAPI, common and schema folders, and no
// exception.

import { describe, expect, it } from "vite-plus/test"
import { RULES as COMMON } from "../../../src/native/common/index.ts"
import { RULES as OPENAPI } from "../../../src/native/openapi/index.ts"
import { RULES as SCHEMA } from "../../../src/native/schema/index.ts"
import { lintWith } from "../support/lint-with.ts"

const nested = (depth: number): unknown =>
  depth === 0
    ? { type: "string", description: "leaf" }
    : { type: "object", required: ["child"], properties: { child: nested(depth - 1) } }

const document = (): string => {
  const paths: Record<string, unknown> = {}
  for (let index = 0; index < 150; index += 1)
    paths[`/pets-${index}/{id}`] = {
      parameters: [{ name: "id", in: "path", required: true, description: "Id", schema: { type: "string" } }],
      get: {
        operationId: `getPet${index}`,
        summary: "Get",
        description: "Gets a pet",
        tags: ["pets"],
        responses: {
          "200": {
            description: "ok",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } },
          },
          "404": { description: "missing" },
        },
      },
    }
  return JSON.stringify({
    openapi: "3.1.0",
    info: { title: "Pets", version: "1", description: "Pets", contact: { name: "a" }, license: { name: "MIT" } },
    servers: [{ url: "https://api.petstore.io" }],
    tags: [{ name: "pets", description: "Pets" }],
    paths,
    components: { schemas: { Pet: nested(200) } },
  })
}

describe("robustness", () => {
  it("lints a large, deeply nested valid document without results", async () => {
    const text = document()
    for (const rule of [...OPENAPI, ...COMMON, ...SCHEMA])
      expect([rule.id, await lintWith(rule, text)]).toEqual([rule.id, []])
  })
})
