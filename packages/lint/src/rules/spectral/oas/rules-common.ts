// oxlint-disable unicorn/no-thenable -- rule definitions name their clauses `then`, as Spectral's do
// spectral:oas rules for every OpenAPI version.
// From @stoplight/spectral-rulesets 1.23.1 (Apache-2.0, Copyright 2018 Stoplight, Inc.); see the package README.

import { oas2, oas3_0 } from "../../../model/index.ts"
import type { RuleDefinitions } from "../../builtin/types.ts"

export const OAS_COMMON_RULES: RuleDefinitions = {
  "operation-success-response": {
    description: 'Operation must have at least one "2xx" or "3xx" response.',
    recommended: true,
    given: "#OperationObject",
    then: { field: "responses", function: "oasOpSuccessResponse" },
  },
  "operation-operationId-unique": {
    description: 'Every operation must have unique "operationId".',
    severity: 0,
    recommended: true,
    given: "$.paths",
    then: { function: "oasOpIdUnique" },
  },
  "operation-parameters": {
    description: "Operation parameters are unique and non-repeating.",
    message: "{{error}}",
    recommended: true,
    given: "#OperationObject.parameters",
    then: { function: "oasOpParams" },
  },
  "operation-tag-defined": {
    description: "Operation tags must be defined in global tags.",
    recommended: true,
    given: "$",
    then: { function: "oasTagDefined" },
  },
  "path-params": {
    description: "Path parameters must be defined and valid.",
    message: "{{error}}",
    severity: 0,
    recommended: true,
    given: "$.paths",
    then: { function: "oasPathParam" },
  },
  "contact-properties": {
    description: 'Contact object must have "name", "url" and "email".',
    recommended: false,
    given: "$.info.contact",
    then: [
      { field: "name", function: "truthy" },
      { field: "url", function: "truthy" },
      { field: "email", function: "truthy" },
    ],
  },
  "duplicated-entry-in-enum": {
    description: "Enum values must not have duplicate entry.",
    message: "{{error}}",
    severity: "warn",
    recommended: true,
    given: ["$..[?(@property !== 'properties' && @ != null && @.enum && @.enum.constructor.name === 'Array')]"],
    then: { field: "enum", function: "oasSchema", functionOptions: { schema: { type: "array", uniqueItems: true } } },
  },
  "info-contact": {
    description: 'Info object must have "contact" object.',
    recommended: true,
    given: "$",
    then: { field: "info.contact", function: "truthy" },
  },
  "info-description": {
    description: 'Info "description" must be present and non-empty string.',
    recommended: true,
    given: "$",
    then: { field: "info.description", function: "truthy" },
  },
  "info-license": {
    description: 'Info object must have "license" object.',
    recommended: false,
    given: "$",
    then: { field: "info.license", function: "truthy" },
  },
  "license-url": {
    description: 'License object must include "url".',
    recommended: false,
    given: "$",
    then: { field: "info.license.url", function: "truthy" },
  },
  "no-eval-in-markdown": {
    description: 'Markdown descriptions must not have "eval(".',
    recommended: true,
    given: "$..[description,title]",
    then: { function: "pattern", functionOptions: { notMatch: "eval\\(" } },
  },
  "no-script-tags-in-markdown": {
    description: 'Markdown descriptions must not have "<script>" tags.',
    recommended: true,
    given: "$..[description,title]",
    then: { function: "pattern", functionOptions: { notMatch: "<script" } },
  },
  "openapi-tags-alphabetical": {
    description: 'OpenAPI object must have alphabetical "tags".',
    recommended: false,
    given: "$",
    then: { field: "tags", function: "alphabetical", functionOptions: { keyedBy: "name" } },
  },
  "openapi-tags-uniqueness": {
    description: "Each tag must have a unique name.",
    message: "{{error}}",
    severity: "error",
    recommended: true,
    given: "$.tags",
    then: { function: "uniquenessTags" },
  },
  "openapi-tags": {
    description: 'OpenAPI object must have non-empty "tags" array.',
    recommended: false,
    given: "$",
    then: {
      field: "tags",
      function: "schema",
      functionOptions: { dialect: "draft7", schema: { type: "array", minItems: 1 } },
    },
  },
  "operation-description": {
    description: 'Operation "description" must be present and non-empty string.',
    recommended: true,
    given: "#OperationObject",
    then: { field: "description", function: "truthy" },
  },
  "operation-operationId": {
    description: 'Operation must have "operationId".',
    recommended: true,
    given: "#OperationObject",
    then: { field: "operationId", function: "truthy" },
  },
  "operation-operationId-valid-in-url": {
    message: "operationId must not contain characters that are invalid when used in URL.",
    recommended: true,
    given: "#OperationObject",
    then: {
      field: "operationId",
      function: "pattern",
      functionOptions: { match: "^[A-Za-z0-9-._~:/?#\\[\\]@!\\$&'()*+,;=]*$" },
    },
  },
  "operation-singular-tag": {
    description: "Operation must not have more than a single tag.",
    recommended: false,
    given: "#OperationObject",
    then: { field: "tags", function: "length", functionOptions: { max: 1 } },
  },
  "operation-tags": {
    description: 'Operation must have non-empty "tags" array.',
    recommended: true,
    given: "#OperationObject",
    then: {
      field: "tags",
      function: "schema",
      functionOptions: { dialect: "draft7", schema: { type: "array", minItems: 1 } },
    },
  },
  "path-declarations-must-exist": {
    message: 'Path parameter declarations must not be empty, ex."/given/{}" is invalid.',
    recommended: true,
    given: "$.paths",
    then: { field: "@key", function: "pattern", functionOptions: { notMatch: "{}" } },
  },
  "path-keys-no-trailing-slash": {
    message: "Path must not end with slash.",
    recommended: true,
    given: "$.paths",
    then: { field: "@key", function: "pattern", functionOptions: { notMatch: ".+\\/$" } },
  },
  "path-not-include-query": {
    description: "Path must not include query string.",
    recommended: true,
    given: "$.paths",
    then: { field: "@key", function: "pattern", functionOptions: { notMatch: "\\?" } },
  },
  "tag-description": {
    description: 'Tag object must have "description".',
    recommended: false,
    given: "$.tags[*]",
    then: { field: "description", function: "truthy" },
  },
  "no-$ref-siblings": {
    description: "Property must not be placed among $ref",
    message: "{{error}}",
    severity: 0,
    recommended: true,
    formats: [oas2, oas3_0],
    given: "$..[?(@property === '$ref')]",
    resolved: false,
    then: { function: "refSiblings" },
  },
  "array-items": {
    message: 'Schemas with "type: array", require a sibling "items" field',
    severity: 0,
    recommended: true,
    given: "#ArrayProperties",
    resolved: false,
    then: { field: "items", function: "truthy" },
  },
  "typed-enum": {
    description: "Enum values must respect the specified type.",
    message: "{{error}}",
    recommended: true,
    given: "$..[?(@ && @.enum && @.type)]",
    then: { function: "typedEnum" },
  },
}
