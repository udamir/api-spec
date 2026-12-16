// The object tables of OpenAPI 3.0 (3.0.4), 3.1 (3.1.1) and 3.2 (3.2.0), section "Schema" of each specification. 3.1
// and 3.2 are written as changes to the version before. The 3.0 Schema Object's validation keywords take their types
// from its JSON Schema subset and are left to `schema-valid`; 3.1+ Schema Objects are JSON Schema 2020-12 schemas,
// whose vocabularies allow any keyword, and have no table.

import { extendTable, table, type VersionTables } from "./table.ts"

const PARAMETER_STYLES = "matrix|label|form|simple|spaceDelimited|pipeDelimited|deepObject"
const SERIALIZATION = "explode:b allowReserved:b schema:o example:* examples:o content:o"

const OAS3_0 = {
  Document: table("Document", "openapi!:s info!:o servers:a paths!:o components:o security:a tags:a externalDocs:o"),
  Info: table("Info", "title!:s description:s termsOfService:s contact:o license:o version!:s"),
  Contact: table("Contact", "name:s url:s email:s"),
  License: table("License", "name!:s url:s"),
  Server: table("Server", "url!:s description:s variables:o"),
  ServerVariable: table("Server variable", "enum:a default!:s description:s"),
  Components: table(
    "Components",
    "schemas:o responses:o parameters:o examples:o requestBodies:o headers:o securitySchemes:o links:o callbacks:o",
  ),
  PathItem: table(
    "Path item",
    "$ref:s summary:s description:s get:o put:o post:o delete:o options:o head:o patch:o trace:o servers:a " +
      "parameters:a",
  ),
  Operation: table(
    "Operation",
    "tags:a summary:s description:s externalDocs:o operationId:s parameters:a requestBody:o responses!:o " +
      "callbacks:o deprecated:b security:a servers:a",
  ),
  ExternalDocs: table("External documentation", "description:s url!:s"),
  Parameter: table(
    "Parameter",
    `name!:s in!:query|header|path|cookie description:s required:b deprecated:b allowEmptyValue:b ` +
      `style:${PARAMETER_STYLES} ${SERIALIZATION}`,
  ),
  RequestBody: table("Request body", "description:s content!:o required:b"),
  MediaType: table("Media type", "schema:o example:* examples:o encoding:o"),
  Encoding: table(
    "Encoding",
    "contentType:s headers:o style:form|spaceDelimited|pipeDelimited|deepObject explode:b allowReserved:b",
  ),
  Response: table("Response", "description!:s headers:o content:o links:o"),
  Example: table("Example", "summary:s description:s value:* externalValue:s"),
  Link: table("Link", "operationRef:s operationId:s parameters:o requestBody:* description:s server:o"),
  Header: table("Header", `description:s required:b deprecated:b allowEmptyValue:b style:s ${SERIALIZATION}`),
  Tag: table("Tag", "name!:s description:s externalDocs:o"),
  Schema: table(
    "Schema",
    "title:* multipleOf:* maximum:* exclusiveMaximum:* minimum:* exclusiveMinimum:* maxLength:* minLength:* " +
      "pattern:* maxItems:* minItems:* uniqueItems:* maxProperties:* minProperties:* required:* enum:* type:s " +
      "allOf:* oneOf:* anyOf:* not:* items:* properties:* additionalProperties:* description:* format:* default:* " +
      "nullable:b discriminator:o readOnly:b writeOnly:b xml:o externalDocs:o example:* deprecated:b",
  ),
  Discriminator: table("Discriminator", "propertyName!:s mapping:o"),
  XML: table("XML", "name:s namespace:s prefix:s attribute:b wrapped:b"),
  SecurityScheme: table(
    "Security scheme",
    "type!:apiKey|http|oauth2|openIdConnect description:s name:s in:query|header|cookie scheme:s bearerFormat:s " +
      "flows:o openIdConnectUrl:s",
  ),
  OAuthFlows: table("OAuth flows", "implicit:o password:o clientCredentials:o authorizationCode:o"),
  OAuthFlow: table("OAuth flow", "authorizationUrl:s tokenUrl:s refreshUrl:s scopes!:o"),
} satisfies VersionTables

/** The 3.0 tables but the Schema Object's. */
const withoutSchema = (tables: VersionTables): VersionTables =>
  Object.fromEntries(Object.entries(tables).filter(([kind]) => kind !== "Schema"))

const OAS3_1 = {
  ...withoutSchema(OAS3_0),
  // `paths` is optional: the one-of requirement of `paths`, `components` and `webhooks` is a condition
  Document: extendTable(OAS3_0.Document, "jsonSchemaDialect:s webhooks:o", ["paths"]),
  Info: extendTable(OAS3_0.Info, "summary:s"),
  License: extendTable(OAS3_0.License, "identifier:s"),
  Components: extendTable(OAS3_0.Components, "pathItems:o"),
  SecurityScheme: extendTable(OAS3_0.SecurityScheme, "type!:apiKey|http|mutualTLS|oauth2|openIdConnect"),
  Server: OAS3_0.Server,
  PathItem: OAS3_0.PathItem,
  Parameter: OAS3_0.Parameter,
  MediaType: OAS3_0.MediaType,
  Encoding: OAS3_0.Encoding,
  Response: OAS3_0.Response,
  Example: OAS3_0.Example,
  Tag: OAS3_0.Tag,
  OAuthFlows: OAS3_0.OAuthFlows,
  OAuthFlow: OAS3_0.OAuthFlow,
  Discriminator: OAS3_0.Discriminator,
  XML: OAS3_0.XML,
} satisfies VersionTables

const OAS3_2: VersionTables = {
  ...OAS3_1,
  Document: extendTable(OAS3_1.Document, "$self:s"),
  Server: extendTable(OAS3_1.Server, "name:s"),
  Components: extendTable(OAS3_1.Components, "mediaTypes:o"),
  PathItem: extendTable(OAS3_1.PathItem, "query:o additionalOperations:o"),
  Parameter: extendTable(OAS3_1.Parameter, `in!:query|querystring|header|path|cookie style:${PARAMETER_STYLES}|cookie`),
  MediaType: extendTable(OAS3_1.MediaType, "description:s itemSchema:o prefixEncoding:a itemEncoding:o"),
  Encoding: extendTable(OAS3_1.Encoding, "encoding:o prefixEncoding:a itemEncoding:o"),
  Response: extendTable(OAS3_1.Response, "summary:s", ["description"]),
  Example: extendTable(OAS3_1.Example, "dataValue:* serializedValue:s"),
  Tag: extendTable(OAS3_1.Tag, "summary:s parent:s kind:s"),
  SecurityScheme: extendTable(OAS3_1.SecurityScheme, "oauth2MetadataUrl:s deprecated:b"),
  OAuthFlows: extendTable(OAS3_1.OAuthFlows, "deviceAuthorization:o"),
  OAuthFlow: extendTable(OAS3_1.OAuthFlow, "deviceAuthorizationUrl:s"),
  Discriminator: extendTable(OAS3_1.Discriminator, "defaultMapping:s"),
  XML: extendTable(OAS3_1.XML, "nodeType:element|attribute|text|cdata|none"),
}

export const OPENAPI3: Readonly<Record<string, VersionTables>> = { oas3_0: OAS3_0, oas3_1: OAS3_1, oas3_2: OAS3_2 }
