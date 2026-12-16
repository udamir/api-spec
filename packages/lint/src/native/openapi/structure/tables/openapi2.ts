// The object tables of OpenAPI 2.0 (Swagger 2.0, section "Specification", "Schema"). The Schema Object's validation
// keywords take their types from JSON Schema draft 4 and are left to `schema-valid`; only the members OpenAPI adds or
// restricts are typed here.

import { table, type VersionTables } from "./table.ts"

const VALUES =
  "format:s default:* maximum:n exclusiveMaximum:b minimum:n exclusiveMinimum:b maxLength:i minLength:i pattern:s " +
  "maxItems:i minItems:i uniqueItems:b enum:a multipleOf:n items:o"
const SIMPLE_TYPES = "string|number|integer|boolean|array"

export const OPENAPI2: VersionTables = {
  Document: table(
    "Document",
    "swagger!:s info!:o host:s basePath:s schemes:a consumes:a produces:a paths!:o definitions:o parameters:o " +
      "responses:o securityDefinitions:o security:a tags:a externalDocs:o",
  ),
  Info: table("Info", "title!:s description:s termsOfService:s contact:o license:o version!:s"),
  Contact: table("Contact", "name:s url:s email:s"),
  License: table("License", "name!:s url:s"),
  PathItem: table("Path item", "$ref:s get:o put:o post:o delete:o options:o head:o patch:o parameters:a"),
  Operation: table(
    "Operation",
    "tags:a summary:s description:s externalDocs:o operationId:s consumes:a produces:a parameters:a responses!:o " +
      "schemes:a deprecated:b security:a",
  ),
  ExternalDocs: table("External documentation", "description:s url!:s"),
  Parameter: table(
    "Parameter",
    `name!:s in!:query|header|path|formData|body description:s required:b schema:o type:${SIMPLE_TYPES}|file ` +
      `allowEmptyValue:b collectionFormat:csv|ssv|tsv|pipes|multi ${VALUES}`,
  ),
  Items: table("Items", `type!:${SIMPLE_TYPES} collectionFormat:csv|ssv|tsv|pipes ${VALUES}`),
  Header: table("Header", `description:s type!:${SIMPLE_TYPES} collectionFormat:csv|ssv|tsv|pipes ${VALUES}`),
  Response: table("Response", "description!:s schema:o headers:o examples:o"),
  Tag: table("Tag", "name!:s description:s externalDocs:o"),
  SecurityScheme: table(
    "Security scheme",
    "type!:basic|apiKey|oauth2 description:s name:s in:query|header flow:implicit|password|application|accessCode " +
      "authorizationUrl:s tokenUrl:s scopes:o",
  ),
  Schema: table(
    "Schema",
    "$ref:s format:* title:* description:* default:* multipleOf:* maximum:* exclusiveMaximum:* minimum:* " +
      "exclusiveMinimum:* maxLength:* minLength:* pattern:* maxItems:* minItems:* uniqueItems:* maxProperties:* " +
      "minProperties:* required:* enum:* type:s items:o allOf:* properties:* additionalProperties:* discriminator:s " +
      "readOnly:b xml:o externalDocs:o example:*",
  ),
  XML: table("XML", "name:s namespace:s prefix:s attribute:b wrapped:b"),
}
