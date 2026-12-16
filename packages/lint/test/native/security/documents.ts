// Documents of the security pack's tests, written as data: an OpenAPI 3.x or Swagger 2.0 document around the members
// a case needs, as JSON text, and the versions every OpenAPI rule is checked on.

export const OPENAPI_3 = ["3.0.3", "3.1.0", "3.2.0"] as const

type Members = Readonly<Record<string, unknown>>

const INFO = { title: "t", version: "1" }

/** An OpenAPI 3.x document of the version with the members (no `paths`: an empty map). */
export const oas3 = (version: string, members: Members): string =>
  JSON.stringify({ openapi: version, info: INFO, paths: {}, ...members })

/** A Swagger 2.0 document with the members (no `paths`: an empty map). */
export const oas2 = (members: Members): string => JSON.stringify({ swagger: "2.0", info: INFO, paths: {}, ...members })

/** An AsyncAPI document of the version with the members. */
export const asyncapi = (version: string, members: Members): string =>
  JSON.stringify({ asyncapi: version, info: INFO, ...(version.startsWith("2.") ? { channels: {} } : {}), ...members })

/** A response with only a description. */
export const OK = { description: "ok" }

/** An operation with the members and a 200 response. */
export const operation = (members: Members = {}): Members => ({ responses: { "200": OK }, ...members })

/** Components with a bearer scheme ("bearer") and a scoped OAuth 2.0 scheme ("oauth"), for OpenAPI 3.x. */
export const SCHEMES_3 = {
  bearer: { type: "http", scheme: "bearer" },
  oauth: {
    type: "oauth2",
    flows: { clientCredentials: { tokenUrl: "https://auth.example.com/token", scopes: { read: "r", admin: "a" } } },
  },
}

/** Security definitions with an API key in a header ("key"), for Swagger 2.0. */
export const SCHEMES_2 = { key: { type: "apiKey", name: "X-Key", in: "header" } }

/** A document nested deeply: a request schema of `depth` levels of objects, each with a few properties. */
export const deepSchema = (depth: number, leaf: Members): Members => {
  let schema: Members = leaf
  for (let level = 0; level < depth; level += 1)
    schema = {
      type: "object",
      additionalProperties: false,
      properties: { child: schema, name: { type: "string", maxLength: 10, format: "email" } },
    }
  return schema
}
