// oxlint-disable unicorn/no-thenable -- rule definitions name their clauses `then`, as Spectral's do
// spectral:oas rules for OpenAPI 3.x.
// From @stoplight/spectral-rulesets 1.23.1 (Apache-2.0, Copyright 2018 Stoplight, Inc.); see the package README.

import { oas3, oas3_1, oas3_2 } from "../../../model/index.ts"
import type { RuleDefinitions } from "../../builtin/types.ts"

export const OAS3_RULES: RuleDefinitions = {
  "oas3-api-servers": {
    description: 'OpenAPI "servers" must be present and non-empty array.',
    recommended: true,
    formats: [oas3],
    given: "$",
    then: {
      field: "servers",
      function: "schema",
      functionOptions: { dialect: "draft7", schema: { items: { type: "object" }, minItems: 1, type: "array" } },
    },
  },
  "oas3-examples-value-or-externalValue": {
    description: 'Examples must have either "value" or "externalValue" field.',
    recommended: true,
    formats: [oas3],
    given: [
      "$.components.examples[*]",
      "$.paths[*][*]..content[*].examples[*]",
      "$.paths[*][*]..parameters[*].examples[*]",
      "$.components.parameters[*].examples[*]",
      "$.paths[*][*]..headers[*].examples[*]",
      "$.components.headers[*].examples[*]",
    ],
    then: { function: "xor", functionOptions: { properties: ["externalValue", "value"] } },
  },
  "oas3-operation-security-defined": {
    description: 'Operation "security" values must match a scheme defined in the "components.securitySchemes" object.',
    message: "{{error}}",
    recommended: true,
    formats: [oas3],
    given: "#SecurityRequirementObject",
    then: { function: "oasSecurityDefined", functionOptions: { oasVersion: 3 } },
  },
  "oas3-parameter-description": {
    description: 'Parameter objects must have "description".',
    recommended: false,
    formats: [oas3],
    given: [
      "#PathItem.parameters[?(@ && @.in)]",
      "#OperationObject.parameters[?(@ && @.in)]",
      "$.components.parameters[?(@ && @.in)]",
    ],
    then: { field: "description", function: "truthy" },
  },
  "oas3-server-not-example.com": {
    description: "Server URL must not point at example.com.",
    recommended: false,
    formats: [oas3],
    given: "$.servers[*].url",
    then: { function: "pattern", functionOptions: { notMatch: "example\\.com" } },
  },
  "oas3-server-trailing-slash": {
    description: "Server URL must not have trailing slash.",
    recommended: true,
    formats: [oas3],
    given: "$.servers[*].url",
    then: { function: "pattern", functionOptions: { notMatch: "./$" } },
  },
  "oas3-valid-media-example": {
    description: "Examples must be valid against their defined schema.",
    message: "{{error}}",
    severity: 0,
    recommended: true,
    formats: [oas3],
    given: [
      "$..content..[?(@ && @.schema && (@.example !== void 0 || @.examples))]",
      "$..headers..[?(@ && @.schema && (@.example !== void 0 || @.examples))]",
      "$..parameters..[?(@ && @.schema && (@.example !== void 0 || @.examples))]",
    ],
    then: { function: "oasExample", functionOptions: { schemaField: "schema", oasVersion: 3, type: "media" } },
  },
  "oas3-valid-schema-example": {
    description: "Examples must be valid against their defined schema.",
    message: "{{error}}",
    severity: 0,
    recommended: true,
    formats: [oas3],
    given: [
      "$.components.schemas..[?(@property !== 'properties' && @ && (@ && @.example !== void 0 || @.default !== void 0) && (@.enum || @.type || @.format || @.$ref || @.properties || @.items))]",
      "$..content..[?(@property !== 'properties' && @ && (@ && @.example !== void 0 || @.default !== void 0) && (@.enum || @.type || @.format || @.$ref || @.properties || @.items))]",
      "$..headers..[?(@property !== 'properties' && @ && (@ && @.example !== void 0 || @.default !== void 0) && (@.enum || @.type || @.format || @.$ref || @.properties || @.items))]",
      "$..parameters..[?(@property !== 'properties' && @ && (@ && @.example !== void 0 || @.default !== void 0) && (@.enum || @.type || @.format || @.$ref || @.properties || @.items))]",
    ],
    then: { function: "oasExample", functionOptions: { schemaField: "$", oasVersion: 3, type: "schema" } },
  },
  "oas3-schema": {
    description: "Validate structure of OpenAPI v3 specification.",
    message: "{{error}}.",
    severity: 0,
    recommended: true,
    formats: [oas3],
    given: "$",
    resolved: false,
    then: { function: "oasDocumentSchema" },
  },
  "oas3-unused-component": {
    message: "Potentially unused component has been detected.",
    recommended: true,
    formats: [oas3],
    given: "$",
    resolved: false,
    then: { function: "oasUnusedComponent" },
  },
  "oas3-server-variables": {
    description: "Server variables must be defined and valid and there must be no unused variables.",
    message: "{{error}}",
    severity: 0,
    recommended: true,
    given: ["$.servers[*]", "#PathItem.servers[*]", "#OperationObject.servers[*]", "#LinkObject.server"],
    then: { function: "serverVariables", functionOptions: { checkSubstitutions: true, requireDefault: true } },
  },
  "oas3-callbacks-in-callbacks": {
    message: "Callbacks should not be defined within a callback",
    recommended: true,
    formats: [oas3],
    given: ["#OperationObject.callbacks[*][*][*].callbacks"],
    then: { function: "undefined" },
  },
  "oas3_1-servers-in-webhook": {
    message: "Servers should not be defined in a webhook.",
    recommended: true,
    formats: [oas3_1, oas3_2],
    given: ["$.webhooks.servers", "$.webhooks[*][*].servers"],
    then: { function: "undefined" },
  },
  "oas3_1-callbacks-in-webhook": {
    message: "Callbacks should not be defined in a webhook.",
    recommended: true,
    formats: [oas3_1, oas3_2],
    given: ["$.webhooks[*][*].callbacks"],
    then: { function: "undefined" },
  },
  "oas3_2-no-deprecated-xml-attribute": {
    message: '"xml.attribute" is deprecated in OAS 3.2; use "xml.nodeType: attribute" instead.',
    recommended: true,
    formats: [oas3_2],
    given: ["$..[?(@ && @.xml)].xml"],
    then: {
      function: "schema",
      functionOptions: { schema: { not: { properties: { attribute: { const: true } }, required: ["attribute"] } } },
    },
  },
}
