// Redocly's Arazzo 1.0 type tree (Redocly CLI 2.87.0 `packages/core/src/types/arazzo.ts`, MIT, see NOTICE). The
// `description` texts of Redocly's types are left out: `struct` does not read them.

import { Oas3_2Types } from "./document-schema-oas3-2.ts"
import { listOf, mapOf, type NodeType, type ResolveTypeFn } from "./document-schema-types.ts"

const X = { extensionsPrefix: "x-" } as const
const STRING = { type: "string" } as const

const Root: NodeType = {
  properties: {
    arazzo: { type: "string", pattern: /^1\.0\.\d+(-.+)?$/ },
    info: "Info",
    sourceDescriptions: "SourceDescriptions",
    workflows: "Workflows",
    components: "Components",
  },
  required: ["arazzo", "info", "sourceDescriptions", "workflows"],
  ...X,
}

const Components: NodeType = {
  properties: {
    inputs: "NamedInputs",
    parameters: "NamedParameters",
    successActions: "NamedSuccessActions",
    failureActions: "NamedFailureActions",
  },
  ...X,
}

const Info: NodeType = {
  properties: { title: STRING, description: STRING, summary: STRING, version: STRING },
  required: ["title", "version"],
  ...X,
}

const field = (value: unknown, member: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, member) : undefined

/** `value?.type === 'openapi'` (Redocly reads members of any value, so a string's `type` is undefined). */
const SourceDescriptions: NodeType = {
  properties: {},
  items: (value) => (field(value, "type") === "openapi" ? "OpenAPISourceDescription" : "ArazzoSourceDescription"),
}

const sourceDescription = (type: string, extra: NodeType["properties"] = {}): NodeType => ({
  properties: { name: STRING, type: { type: "string", enum: [type] }, url: STRING, ...extra },
  required: ["name", "type", "url"],
  ...X,
})

const ReusableObject: NodeType = {
  properties: { reference: STRING, value: {} },
  required: ["reference"],
  ...X,
}

const Parameter: NodeType = {
  properties: { in: { type: "string", enum: ["header", "query", "path", "cookie"] }, name: STRING, value: {} },
  required: ["name", "value"],
  ...X,
}

/** A list item: a Reusable Object when `reference` is truthy. */
export const byReference =
  (item: string): ResolveTypeFn =>
  (value) =>
    field(value, "reference") ? "ReusableObject" : item

/** An action list item: the action when `type` and `name` are truthy, else a Reusable Object. */
const byAction =
  (action: string): ResolveTypeFn =>
  (value) =>
    field(value, "type") && field(value, "name") ? action : "ReusableObject"

const Workflow: NodeType = {
  properties: {
    workflowId: STRING,
    summary: STRING,
    description: STRING,
    parameters: "Parameters",
    dependsOn: { type: "array", items: STRING },
    inputs: "Schema",
    outputs: "Outputs",
    steps: "Steps",
    successActions: "OnSuccessActionList",
    failureActions: "OnFailureActionList",
    "x-security": "ExtendedSecurityList",
  },
  required: ["workflowId", "steps"],
  ...X,
}

const Step: NodeType = {
  properties: {
    stepId: STRING,
    description: STRING,
    operationId: STRING,
    operationPath: STRING,
    workflowId: STRING,
    parameters: "Parameters",
    successCriteria: listOf("CriterionObject", { minItems: 1 }),
    onSuccess: "OnSuccessActionList",
    onFailure: "OnFailureActionList",
    outputs: "Outputs",
    "x-operation": "ExtendedOperation",
    "x-security": "ExtendedSecurityList",
    requestBody: "RequestBody",
  },
  required: ["stepId"],
  requiredOneOf: ["x-operation", "operationId", "operationPath", "workflowId"],
  ...X,
}

const RequestBody: NodeType = {
  properties: { contentType: STRING, payload: {}, replacements: listOf("Replacement") },
  ...X,
}

const Replacement: NodeType = { properties: { target: STRING, value: {} }, required: ["target", "value"], ...X }

const ExtendedSecurity: NodeType = {
  properties: { schemeName: STRING, values: {}, scheme: "SecurityScheme" },
  required: ["values"],
  requiredOneOf: ["schemeName", "scheme"],
}

const METHODS = ["get", "post", "put", "delete", "patch", "head", "options", "trace", "connect", "query"]

const ExtendedOperation: NodeType = {
  properties: { url: STRING, method: { enum: [...METHODS, ...METHODS.map((method) => method.toUpperCase())] } },
  required: ["url", "method"],
}

/** `type`: a string of the condition types, a JSONPath or an XPath criterion; nothing for a falsy value. */
const criterionType: ResolveTypeFn = (value) => {
  if (!value) return undefined
  if (typeof value === "string") return { enum: ["regex", "jsonpath", "simple", "xpath"] }
  return field(value, "type") === "jsonpath" ? "JSONPathCriterion" : "XPathCriterion"
}

const CriterionObject: NodeType = {
  properties: { condition: STRING, context: STRING, type: criterionType },
  required: (value) => (field(value, "type") === undefined ? ["condition"] : ["condition", "context"]),
}

const expression = (type: string, versions: readonly string[]): NodeType => ({
  properties: { type: { type: "string", enum: [type] }, version: { type: "string", enum: versions } },
})

const SuccessActionObject: NodeType = {
  properties: {
    name: STRING,
    type: { type: "string", enum: ["goto", "end"] },
    stepId: STRING,
    workflowId: STRING,
    criteria: listOf("CriterionObject", { minItems: 1 }),
  },
  required: ["type", "name"],
}

const FailureActionObject: NodeType = {
  properties: {
    name: STRING,
    type: { type: "string", enum: ["goto", "retry", "end"] },
    workflowId: STRING,
    stepId: STRING,
    retryAfter: { type: "number", minimum: 0 },
    retryLimit: { type: "number", minimum: 0 },
    criteria: listOf("CriterionObject"),
  },
  required: ["type", "name"],
}

export const Arazzo1Types: Readonly<Record<string, NodeType>> = {
  Root,
  Info,
  SourceDescriptions,
  OpenAPISourceDescription: sourceDescription("openapi", { "x-serverUrl": STRING }),
  ArazzoSourceDescription: sourceDescription("arazzo"),
  Parameters: { properties: {}, items: byReference("Parameter") },
  Parameter,
  ReusableObject,
  Workflows: listOf("Workflow", { minItems: 1 }),
  Workflow,
  Steps: listOf("Step", { minItems: 1 }),
  Step,
  RequestBody,
  Replacement,
  ExtendedOperation,
  ExtendedSecurityList: listOf("ExtendedSecurity"),
  ExtendedSecurity,
  Outputs: { properties: {}, additionalProperties: STRING },
  CriterionObject,
  XPathCriterion: expression("xpath", ["xpath-30", "xpath-20", "xpath-10"]),
  JSONPathCriterion: expression("jsonpath", ["draft-goessner-dispatch-jsonpath-00"]),
  SuccessActionObject,
  OnSuccessActionList: { properties: {}, items: byAction("SuccessActionObject") },
  FailureActionObject,
  OnFailureActionList: { properties: {}, items: byAction("FailureActionObject") },
  Schema: Oas3_2Types.Schema,
  NamedSchemas: mapOf("Schema"),
  ExternalDocs: Oas3_2Types.ExternalDocs,
  DiscriminatorMapping: Oas3_2Types.DiscriminatorMapping,
  Discriminator: Oas3_2Types.Discriminator,
  DependentRequired: Oas3_2Types.DependentRequired,
  SchemaProperties: Oas3_2Types.SchemaProperties,
  PatternProperties: Oas3_2Types.SchemaProperties,
  Components,
  NamedInputs: mapOf("Schema"),
  NamedParameters: { properties: {}, additionalProperties: "Parameter" },
  NamedSuccessActions: { properties: {}, additionalProperties: "SuccessActionObject" },
  NamedFailureActions: { properties: {}, additionalProperties: "FailureActionObject" },
  Xml: Oas3_2Types.Xml,
  SecurityScheme: Oas3_2Types.SecurityScheme,
  OAuth2Flows: Oas3_2Types.OAuth2Flows,
  ImplicitFlow: Oas3_2Types.ImplicitFlow,
  PasswordFlow: Oas3_2Types.PasswordFlow,
  ClientCredentials: Oas3_2Types.ClientCredentials,
  AuthorizationCode: Oas3_2Types.AuthorizationCode,
  DeviceAuthorization: Oas3_2Types.DeviceAuthorization,
}
