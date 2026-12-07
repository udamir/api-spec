// The JSON Schema draft 7 types of Redocly's AsyncAPI trees (Redocly CLI 2.87.0
// `packages/core/src/types/json-schema-draft7.shared.ts`, MIT, see NOTICE).

import { booleanOr, listOf, listOr, mappingValue, type NodeType, type ScalarSchema } from "./document-schema-types.ts"

const TYPES = ["object", "array", "string", "number", "integer", "boolean", "null"]

/** `type`: one JSON type name, or a list of them. */
export const jsonTypes = (value: unknown): ScalarSchema =>
  Array.isArray(value) ? { type: "array", items: { enum: TYPES } } : { enum: TYPES }

export const Schema: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    $id: { type: "string" },
    $schema: { type: "string" },
    definitions: "NamedSchemas",
    externalDocs: "ExternalDocs",
    discriminator: "Discriminator",
    title: { type: "string" },
    multipleOf: { type: "number", minimum: 0 },
    maximum: { type: "number" },
    minimum: { type: "number" },
    exclusiveMaximum: { type: "number" },
    exclusiveMinimum: { type: "number" },
    maxLength: { type: "integer", minimum: 0 },
    minLength: { type: "integer", minimum: 0 },
    pattern: { type: "string" },
    maxItems: { type: "integer", minimum: 0 },
    minItems: { type: "integer", minimum: 0 },
    uniqueItems: { type: "boolean" },
    maxProperties: { type: "integer", minimum: 0 },
    minProperties: { type: "integer", minimum: 0 },
    required: { type: "array", items: { type: "string" } },
    enum: { type: "array" },
    type: jsonTypes,
    allOf: listOf("Schema"),
    anyOf: listOf("Schema"),
    oneOf: listOf("Schema"),
    not: "Schema",
    if: "Schema",
    // oxlint-disable-next-line unicorn/no-thenable -- the JSON Schema keyword
    then: "Schema",
    else: "Schema",
    contains: "Schema",
    patternProperties: { type: "object" },
    propertyNames: "Schema",
    properties: "SchemaProperties",
    items: listOr("Schema"),
    additionalProperties: booleanOr("Schema"),
    description: { type: "string" },
    format: { type: "string" },
    contentEncoding: { type: "string" },
    contentMediaType: { type: "string" },
    default: null,
    readOnly: { type: "boolean" },
    writeOnly: { type: "boolean" },
    examples: { type: "array" },
    example: { isExample: true },
    deprecated: { type: "boolean" },
    const: null,
    $comment: { type: "string" },
    additionalItems: booleanOr("Schema"),
    dependencies: "Dependencies",
  },
}

export const SchemaProperties: NodeType = {
  properties: {},
  additionalProperties: booleanOr("Schema"),
}

export const Dependencies: NodeType = {
  properties: {},
  additionalProperties: (value) => (Array.isArray(value) ? { type: "array", items: { type: "string" } } : "Schema"),
}

export const DiscriminatorMapping: NodeType = {
  properties: {},
  additionalProperties: mappingValue,
}

export const Discriminator: NodeType = {
  properties: {
    propertyName: { type: "string" },
    mapping: "DiscriminatorMapping",
  },
  required: ["propertyName"],
}
