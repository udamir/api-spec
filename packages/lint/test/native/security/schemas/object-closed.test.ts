import { describe, expect, it } from "vite-plus/test"
import { objectClosed } from "../../../../src/native/security/schemas/object-closed.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { oas3, OK, OPENAPI_3 } from "../documents.ts"
import { BODY_SCHEMA, inBody, inParameter, swagger } from "./cases.ts"

const open = (path: string) => ({
  code: "schema-object-closed",
  message: "Object schema accepts undeclared properties",
  path,
  severity: 0,
})

const OPEN = { type: "object", properties: { name: { type: "string" } } }

describe("schema-object-closed", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(objectClosed)
  })

  it.each(OPENAPI_3)("reports open request objects in OpenAPI %s", async (version) => {
    expect(await lintWith(objectClosed, inBody(version, OPEN))).toEqual([open(BODY_SCHEMA)])
    expect(await lintWith(objectClosed, inBody(version, { properties: { a: {} } }))).toEqual([open(BODY_SCHEMA)])
    expect(await lintWith(objectClosed, inBody(version, { ...OPEN, additionalProperties: true }))).toEqual([
      open(BODY_SCHEMA),
    ])
    expect(await lintWith(objectClosed, inBody(version, { ...OPEN, additionalProperties: {} }))).toEqual([
      open(BODY_SCHEMA),
    ])
  })

  it.each(OPENAPI_3)("accepts closed objects and maps in OpenAPI %s", async (version) => {
    expect(await lintWith(objectClosed, inBody(version, { ...OPEN, additionalProperties: false }))).toEqual([])
    expect(
      await lintWith(objectClosed, inBody(version, { type: "object", additionalProperties: { type: "string" } })),
    ).toEqual([])
    expect(await lintWith(objectClosed, inBody(version, { type: "string" }))).toEqual([])
  })

  it.each(OPENAPI_3)("checks response objects only with direction: all in OpenAPI %s", async (version) => {
    const text = inParameter(version, { type: "integer" }, OPEN)
    expect(await lintWith(objectClosed, text)).toEqual([])
    expect(await lintWith(objectClosed, text, { options: { direction: "all" } })).toEqual([
      open("paths./pets.get.responses.200.content.application/json.schema"),
    ])
  })

  it("accepts unevaluatedProperties of OpenAPI 3.1", async () => {
    expect(await lintWith(objectClosed, inBody("3.1.0", { ...OPEN, unevaluatedProperties: false }))).toEqual([])
  })

  it("leaves out allOf members, written or referenced, and reports a referenced schema once", async () => {
    const text = oas3("3.1.0", {
      paths: {
        "/pets": {
          post: {
            requestBody: {
              content: {
                "application/json": {
                  schema: { allOf: [{ $ref: "#/components/schemas/Base" }, OPEN], unevaluatedProperties: false },
                },
                "application/xml": { schema: { $ref: "#/components/schemas/Open" } },
              },
            },
            responses: { "200": OK },
          },
          put: {
            requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Open" } } } },
            responses: { "200": OK },
          },
        },
      },
      components: { schemas: { Base: OPEN, Open: OPEN } },
    })
    expect(await lintWith(objectClosed, text)).toEqual([open("components.schemas.Open")])
  })

  it("checks Swagger 2.0 body schemas", async () => {
    expect(await lintWith(objectClosed, swagger({ type: "string", format: "date" }, OPEN))).toEqual([
      open("paths./pets.post.parameters.1.schema"),
    ])
    expect(await lintWith(objectClosed, swagger({ type: "string", format: "date" }))).toEqual([])
  })
})
