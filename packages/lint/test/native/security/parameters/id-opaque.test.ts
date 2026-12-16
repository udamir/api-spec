import { describe, expect, it } from "vite-plus/test"
import { idOpaque } from "../../../../src/native/security/parameters/id-opaque.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { oas2, oas3, OK, OPENAPI_3 } from "../documents.ts"

const numeric = (path: string, name: string) => ({
  code: "parameter-id-opaque",
  message: `Parameter "${name}" is a numeric identifier, which is easy to enumerate`,
  path,
  severity: 0,
})

const path = (type: string) =>
  oas2({
    paths: {
      "/pets/{id}": {
        get: { parameters: [{ name: "id", in: "path", required: true, type }], responses: { "200": OK } },
      },
    },
  })

describe("parameter-id-opaque", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(idOpaque)
  })

  it.each(OPENAPI_3)("reports numeric identifiers in paths and queries in OpenAPI %s", async (version) => {
    const parameters = [
      { name: "petId", in: "path", required: true, schema: { type: "integer" } },
      { name: "owner_id", in: "query", schema: { $ref: "#/components/schemas/Number" } },
      {
        name: "tag_id",
        in: "query",
        content: { "text/plain": {}, "application/json": { schema: { type: "integer" } } },
      },
      { name: "X-Request-Id", in: "header", schema: { type: "integer" } },
      { name: "limit", in: "query", schema: { type: "integer" } },
      { name: "uid", in: "query", schema: { type: "string" } },
      { name: "nid", in: "query", content: {} },
      { name: "id" },
      { in: "path" },
    ]
    const text = oas3(version, {
      paths: { "/pets/{petId}": { get: { parameters, responses: { "200": OK } } } },
      components: { schemas: { Number: { type: "number" } } },
    })
    const results = (await lintWith(idOpaque, text)).filter((result) => result.code === idOpaque.id)
    expect(results).toEqual([
      numeric("paths./pets/{petId}.get.parameters.0", "petId"),
      numeric("paths./pets/{petId}.get.parameters.1", "owner_id"),
      numeric("paths./pets/{petId}.get.parameters.2", "tag_id"),
    ])
  })

  it.each(OPENAPI_3)("accepts opaque identifiers in OpenAPI %s", async (version) => {
    const parameters = [{ name: "petId", in: "path", required: true, schema: { type: "string", format: "uuid" } }]
    const text = oas3(version, { paths: { "/pets/{petId}": { get: { parameters, responses: { "200": OK } } } } })
    expect(await lintWith(idOpaque, text)).toEqual([])
  })

  it("checks Swagger 2.0", async () => {
    expect(await lintWith(idOpaque, path("integer"))).toEqual([numeric("paths./pets/{id}.get.parameters.0", "id")])
    expect(await lintWith(idOpaque, path("string"))).toEqual([])
  })
})
