// Requirements of the object tables that depend on a value: fields a Parameter, Security Scheme or OAuth Flow Object
// requires for its location, type or flow ("REQUIRED" with "Applies To"), and the OpenAPI 3.1+ document's "at least
// one of the paths, components, or webhooks fields MUST be present".

import type { JsonObject } from "../../../core/index.ts"

/** The fields a condition requires of an object, and the members of which the object needs at least one. */
export interface Conditional {
  readonly required: readonly string[]
  readonly oneOf?: readonly string[]
}

const NONE: Conditional = { required: [] }

/** Fields required by the security scheme `type` (OpenAPI 2.0 also by the OAuth2 `flow`). */
const SCHEME_FIELDS_2: ReadonlyMap<unknown, readonly string[]> = new Map([
  ["apiKey", ["name", "in"]],
  ["oauth2", ["flow", "scopes"]],
  ["implicit", ["authorizationUrl"]],
  ["password", ["tokenUrl"]],
  ["application", ["tokenUrl"]],
  ["accessCode", ["authorizationUrl", "tokenUrl"]],
])
const SCHEME_FIELDS_3: ReadonlyMap<unknown, readonly string[]> = new Map([
  ["apiKey", ["name", "in"]],
  ["http", ["scheme"]],
  ["oauth2", ["flows"]],
  ["openIdConnect", ["openIdConnectUrl"]],
])

/** Fields an OAuth Flow Object requires by its flow (its key in the OAuth Flows Object). */
const FLOW_FIELDS: ReadonlyMap<unknown, readonly string[]> = new Map([
  ["implicit", ["authorizationUrl"]],
  ["password", ["tokenUrl"]],
  ["clientCredentials", ["tokenUrl"]],
  ["authorizationCode", ["authorizationUrl", "tokenUrl"]],
  ["deviceAuthorization", ["deviceAuthorizationUrl", "tokenUrl"]],
])

const fieldsOf = (map: ReadonlyMap<unknown, readonly string[]>, key: unknown): readonly string[] => map.get(key) ?? []

const securityScheme = (value: JsonObject, version: string): Conditional => {
  if (version !== "oas2") return { required: fieldsOf(SCHEME_FIELDS_3, value["type"]) }
  const flow = value["type"] === "oauth2" ? fieldsOf(SCHEME_FIELDS_2, value["flow"]) : []
  return { required: [...fieldsOf(SCHEME_FIELDS_2, value["type"]), ...flow] }
}

/** OpenAPI 2.0 Parameter: `schema` for a body parameter, `type` for every other. */
const parameter = (value: JsonObject, version: string): Conditional =>
  version !== "oas2" ? NONE : { required: [value["in"] === "body" ? "schema" : "type"] }

/** The value-dependent requirements of an object of a kind; `key` is the object's key in its container. */
export const conditionsOf = (kind: string, value: JsonObject, version: string, key: unknown): Conditional => {
  switch (kind) {
    case "Parameter":
      return parameter(value, version)
    case "SecurityScheme":
      return securityScheme(value, version)
    case "OAuthFlow":
      return { required: fieldsOf(FLOW_FIELDS, key) }
    case "Document":
      return version === "oas3_1" || version === "oas3_2"
        ? { required: [], oneOf: ["paths", "components", "webhooks"] }
        : NONE
    default:
      return NONE
  }
}
