// Documents of the input-validation tests: a schema in a query parameter, in a request body, in a response, and a
// Swagger 2.0 query parameter whose own members are its schema.

import { oas2, oas3, OK } from "../documents.ts"

type Schema = Readonly<Record<string, unknown>>

/** An OpenAPI 3.x document with the schema in a query parameter ("q"), and `response` in a 200 response. */
export const inParameter = (version: string, schema: Schema, response: Schema = {}): string =>
  oas3(version, {
    paths: {
      "/pets": {
        get: {
          parameters: [{ name: "q", in: "query", schema }],
          responses: { "200": { description: "ok", content: { "application/json": { schema: response } } } },
        },
      },
    },
  })

/** An OpenAPI 3.x document with the schema as a request body. */
export const inBody = (version: string, schema: Schema): string =>
  oas3(version, {
    paths: {
      "/pets": { post: { requestBody: { content: { "application/json": { schema } } }, responses: { "200": OK } } },
    },
  })

/** A Swagger 2.0 document with a query parameter ("q") of these members, and the schema as a body parameter. */
export const swagger = (members: Schema, body: Schema = { type: "object", additionalProperties: false }): string =>
  oas2({
    paths: {
      "/pets": {
        post: {
          parameters: [
            { name: "q", in: "query", ...members },
            { name: "body", in: "body", schema: body },
          ],
          responses: { "200": OK },
        },
      },
    },
  })

/** The query parameter's schema path of `inParameter`. */
export const PARAMETER_SCHEMA = "paths./pets.get.parameters.0.schema"

/** The request body's schema path of `inBody`. */
export const BODY_SCHEMA = "paths./pets.post.requestBody.content.application/json.schema"
