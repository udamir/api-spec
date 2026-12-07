// oxlint-disable unicorn/no-thenable -- rule definitions name their clauses `then`, as Spectral's do
// spectral:oas rules for OpenAPI 2.0.
// From @stoplight/spectral-rulesets 1.23.1 (Apache-2.0, Copyright 2018 Stoplight, Inc.); see the package README.

import { oas2 } from "../../../model/index.ts"
import type { RuleDefinitions } from "../../builtin/types.ts"

export const OAS2_RULES: RuleDefinitions = {
  "oas2-operation-formData-consume-check": {
    description:
      'Operations with "in: formData" parameter must include "application/x-www-form-urlencoded" or "multipart/form-data" in their "consumes" property.',
    recommended: true,
    formats: [oas2],
    given: "#OperationObject",
    then: { function: "oasOpFormDataConsumeCheck" },
  },
  "oas2-api-host": {
    description: 'OpenAPI "host" must be present and non-empty string.',
    recommended: true,
    formats: [oas2],
    given: "$",
    then: { field: "host", function: "truthy" },
  },
  "oas2-api-schemes": {
    description: 'OpenAPI host "schemes" must be present and non-empty array.',
    recommended: true,
    formats: [oas2],
    given: "$",
    then: {
      field: "schemes",
      function: "schema",
      functionOptions: { dialect: "draft7", schema: { items: { type: "string" }, minItems: 1, type: "array" } },
    },
  },
  "oas2-discriminator": {
    description: "discriminator property must be defined and required",
    message: "{{error}}",
    severity: 0,
    recommended: true,
    formats: [oas2],
    given: "$.definitions[?(@ && @.discriminator)]",
    then: { function: "oasDiscriminator" },
  },
  "oas2-host-not-example": {
    description: "Host URL must not point at example.com.",
    recommended: false,
    formats: [oas2],
    given: "$",
    then: { field: "host", function: "pattern", functionOptions: { notMatch: "example\\.com" } },
  },
  "oas2-host-trailing-slash": {
    description: "Server URL must not have trailing slash.",
    recommended: true,
    formats: [oas2],
    given: "$",
    then: { field: "host", function: "pattern", functionOptions: { notMatch: "/$" } },
  },
  "oas2-parameter-description": {
    description: 'Parameter objects must have "description".',
    recommended: false,
    formats: [oas2],
    given: "$..parameters[?(@ && @.in)]",
    then: { field: "description", function: "truthy" },
  },
  "oas2-operation-security-defined": {
    description: 'Operation "security" values must match a scheme defined in the "securityDefinitions" object.',
    message: "{{error}}",
    recommended: true,
    formats: [oas2],
    given: "#SecurityRequirementObject",
    then: { function: "oasSecurityDefined", functionOptions: { oasVersion: 2 } },
  },
  "oas2-valid-schema-example": {
    description: "Examples must be valid against their defined schema.",
    message: "{{error}}",
    severity: 0,
    recommended: true,
    formats: [oas2],
    given: [
      "$..definitions..[?(@property !== 'properties' && @ && (@.example !== void 0 || @['x-example'] !== void 0 || @.default !== void 0) && (@.enum || @.type || @.format || @.$ref || @.properties || @.items))]",
      "$..parameters..[?(@property !== 'properties' && @ && (@.example !== void 0 || @['x-example'] !== void 0 || @.default !== void 0) && (@.enum || @.type || @.format || @.$ref || @.properties || @.items))]",
      "$..responses..[?(@property !== 'properties' && @ && (@.example !== void 0 || @['x-example'] !== void 0 || @.default !== void 0) && (@.enum || @.type || @.format || @.$ref || @.properties || @.items))]",
    ],
    then: { function: "oasExample", functionOptions: { schemaField: "$", oasVersion: 2, type: "schema" } },
  },
  "oas2-valid-media-example": {
    description: "Examples must be valid against their defined schema.",
    message: "{{error}}",
    severity: 0,
    recommended: true,
    formats: [oas2],
    given: "$..responses..[?(@ && @.schema && @.examples)]",
    then: { function: "oasExample", functionOptions: { schemaField: "schema", oasVersion: 2, type: "media" } },
  },
  "oas2-anyOf": {
    description: "anyOf is not available in OpenAPI v2, it was added in OpenAPI v3",
    message: '"anyOf" keyword must not be used in OpenAPI v2 document.',
    recommended: true,
    formats: [oas2],
    given: "$..anyOf",
    then: { function: "undefined" },
  },
  "oas2-oneOf": {
    description: "oneOf is not available in OpenAPI v2, it was added in OpenAPI v3",
    message: '"oneOf" keyword must not be used in OpenAPI v2 document.',
    recommended: true,
    formats: [oas2],
    given: "$..oneOf",
    then: { function: "undefined" },
  },
  "oas2-schema": {
    description: "Validate structure of OpenAPI v2 specification.",
    message: "{{error}}.",
    severity: 0,
    recommended: true,
    formats: [oas2],
    given: "$",
    resolved: false,
    then: { function: "oasDocumentSchema" },
  },
  "oas2-unused-definition": {
    description: "Potentially unused definition has been detected.",
    recommended: true,
    formats: [oas2],
    given: "$.definitions",
    resolved: false,
    then: { function: "unreferencedReusableObject", functionOptions: { reusableObjectsLocation: "#/definitions" } },
  },
}
