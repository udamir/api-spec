// What the reference rules (C4b, `./tree/references.ts`) share: Redocly's mapping references and unresolved-file
// wording, the places it does not resolve, the message of a member next to `$ref`, the map members it types and the
// kinds a Reference Object can point to or is allowed at. Redocly 2.87.0
// `rules/common/{no-unresolved-refs,spec-ref-siblings,spec-strict-refs}.ts` (MIT, see NOTICE).

import type { JsonPath } from "../../../core/index.ts"
import { notAllowed, quote } from "../messages.ts"

/** Redocly's `isMappingRef`: a mapping value written as a reference, not a schema name. */
export const isMappingRef = (value: string): boolean =>
  value.startsWith("#") ||
  /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ||
  value.startsWith("./") ||
  value.startsWith("../") ||
  value.includes("/") ||
  /\.(ya?ml|json)$/i.test(value)

/** Redocly's wording of a file that cannot be read (Node's error message without `, open`). */
export const redoclyMessage = (ref: string, message: string): string =>
  ref.startsWith("#")
    ? "Can't resolve $ref"
    : `Can't resolve $ref: ${message.replace(/^(ENOENT: no such file or directory), open (.*)$/s, "$1 $2")}`

/**
 * Redocly does not walk into specification extensions (but types OpenAPI 3.0 `x-webhooks`); a `$ref` that is an
 * extension's whole value is a site it visits.
 */
export const inExtension = (path: JsonPath): boolean =>
  path.some(
    (segment, i) => String(segment).startsWith("x-") && i < path.length - 1 && !(i === 0 && segment === "x-webhooks"),
  )

/** Redocly does not resolve a `$ref` written in an example value (`example`, an Example Object's `value`). */
export const inExample = (path: JsonPath): boolean =>
  path.some(
    (segment, i) =>
      (segment === "example" && path[i - 1] !== "properties") || (segment === "value" && path[i - 2] === "examples"),
  )

/** A member next to a `$ref`. */
export const sibling = (redocly: boolean, member: string): string =>
  redocly
    ? `Property \`${member}\` is not expected here because it is defined alongside \`$ref\`.`
    : notAllowed(`${quote(member)} next to "$ref"`)

/** Map members Redocly types (`SchemaProperties`, `MediaTypesMap`, ...): a `$ref` there is a reference to a map. */
export const MAP_MEMBERS = new Set([
  "properties",
  "patternProperties",
  "content",
  "headers",
  "examples",
  "links",
  "callbacks",
  "encoding",
  "variables",
  "schemas",
  "parameters",
  "requestBodies",
  "securitySchemes",
  "pathItems",
  "mediaTypes",
  "definitions",
  "securityDefinitions",
])

/** Every kind a Reference node can point to. */
export const TARGET_KINDS = [
  "oas:Info",
  "oas:Contact",
  "oas:License",
  "oas:Tag",
  "oas:ExternalDocs",
  "oas:Paths",
  "oas:PathItem",
  "oas:Operation",
  "oas:Parameter",
  "oas:Items",
  "oas:Responses",
  "oas:Response",
  "oas:Header",
  "oas:Schema",
  "oas:XML",
  "oas:SecurityScheme",
  "oas:OAuthFlows",
  "oas:OAuthFlow",
  "oas:SecurityRequirement",
  "oas:Server",
  "oas:ServerVariable",
  "oas:RequestBody",
  "oas:MediaType",
  "oas:Encoding",
  "oas:Example",
  "oas:Link",
  "oas:Callback",
  "oas:Components",
  "oas:Discriminator",
  "asyncapi:Info",
  "asyncapi:Contact",
  "asyncapi:License",
  "asyncapi:Tag",
  "asyncapi:ExternalDocs",
  "asyncapi:Server",
  "asyncapi:ServerVariable",
  "asyncapi:Channel",
  "asyncapi:Operation",
  "asyncapi:OperationTrait",
  "asyncapi:Message",
  "asyncapi:MessageTrait",
  "asyncapi:MessageExample",
  "asyncapi:Parameter",
  "asyncapi:CorrelationId",
  "asyncapi:Schema",
  "asyncapi:Bindings",
  "asyncapi:SecurityScheme",
  "asyncapi:SecurityRequirement",
  "asyncapi:OAuthFlows",
  "asyncapi:OAuthFlow",
  "asyncapi:Components",
  "asyncapi:Reply",
  "asyncapi:ReplyAddress",
]

/** Positions where OpenAPI allows a Reference Object (and a 3.2 `content` entry). */
export const REF_ALLOWED = new Set([
  "oas:Schema",
  "oas:Response",
  "oas:Parameter",
  "oas:RequestBody",
  "oas:Example",
  "oas:Header",
  "oas:SecurityScheme",
  "oas:Link",
  "oas:Callback",
  "oas:PathItem",
])
