// Redocly's Arazzo 1.1 type tree (Redocly CLI 2.87.0 `packages/core/src/types/arazzo1_1.ts`, MIT, see NOTICE): Arazzo
// 1.0's with AsyncAPI source descriptions, Selector Objects, expression types, action parameters and the 1.1 step
// fields.

import { isPlainObject } from "../../../core/index.ts"
import { Arazzo1Types, byReference } from "./document-schema-arazzo.ts"
import type { NodeType, PropType, ResolveTypeFn } from "./document-schema-types.ts"

const STRING = { type: "string" } as const

const base = (name: string): NodeType => {
  const type = Arazzo1Types[name]
  /* v8 ignore next -- every name below is a type of the 1.0 tree */
  if (type === undefined) throw new Error(`no Arazzo 1.0 type ${name}`)
  return type
}

const field = (value: unknown, member: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, member) : undefined

const Root: NodeType = {
  ...base("Root"),
  properties: { ...base("Root").properties, arazzo: { type: "string", pattern: /^1\.1\.\d+(-.+)?$/ }, $self: STRING },
}

const SOURCE_TYPES: Readonly<Record<string, string>> = {
  openapi: "OpenAPISourceDescription",
  asyncapi: "AsyncAPISourceDescription",
}

const SourceDescriptions: NodeType = {
  properties: {},
  items: (value) => {
    const type = field(value, "type")
    return typeof type === "string" && Object.hasOwn(SOURCE_TYPES, type)
      ? SOURCE_TYPES[type]
      : "ArazzoSourceDescription"
  },
}

const AsyncAPISourceDescription: NodeType = {
  properties: { name: STRING, type: { type: "string", enum: ["asyncapi"] }, url: STRING },
  required: ["name", "type", "url"],
  extensionsPrefix: "x-",
}

/** A Selector Object when the value is an object with all of its required members, else anything. */
const parameterValue: ResolveTypeFn = (value) =>
  isPlainObject(value) && "context" in value && "selector" in value && "type" in value ? "SelectorObject" : {}

const parameter = base("Parameter")

const Parameter: NodeType = {
  ...parameter,
  properties: {
    ...parameter.properties,
    value: parameterValue,
    in: { type: "string", enum: ["header", "query", "path", "cookie", "querystring"] },
  },
}

const ActionParameter: NodeType = {
  ...parameter,
  properties: { name: parameter.properties["name"], value: parameterValue },
}

const step = base("Step")

const Step: NodeType = {
  ...step,
  properties: {
    ...step.properties,
    channelPath: STRING,
    action: { type: "string", enum: ["send", "receive"] },
    correlationId: STRING,
    timeout: { type: "integer", minimum: 0 },
    dependsOn: { type: "array", items: STRING },
  },
  requiredOneOf: ["x-operation", "operationId", "operationPath", "channelPath", "workflowId"],
}

const expressionType = (type: string, versions: readonly string[]): NodeType => ({
  properties: { type: { type: "string", enum: [type] }, version: { type: "string", enum: versions } },
  required: ["type", "version"],
})

const EXPRESSION_TYPES: Readonly<Record<string, string>> = {
  jsonpath: "JSONPathExpression",
  xpath: "XPathExpression",
  jsonpointer: "JSONPointerExpression",
}

const expressionTypeOf = (value: unknown): string => {
  const type = field(value, "type")
  const name = typeof type === "string" && Object.hasOwn(EXPRESSION_TYPES, type) ? EXPRESSION_TYPES[type] : undefined
  return name ?? "ExpressionType"
}

/** A string of the given values, else an expression type object; nothing for a falsy optional value. */
const typeOrEnum =
  (values: readonly string[], optional: boolean): ResolveTypeFn =>
  (value): PropType => {
    if (optional && !value) return undefined
    return typeof value === "string" ? { enum: values } : expressionTypeOf(value)
  }

const criterion = base("CriterionObject")

const CriterionObject: NodeType = {
  ...criterion,
  properties: { ...criterion.properties, type: typeOrEnum(["regex", "jsonpath", "simple", "xpath"], true) },
}

const SELECTOR_TYPES = ["jsonpath", "xpath", "jsonpointer"]

const SelectorObject: NodeType = {
  properties: { context: STRING, selector: STRING, type: typeOrEnum(SELECTOR_TYPES, false) },
  required: ["context", "selector", "type"],
  extensionsPrefix: "x-",
}

const replacement = base("Replacement")

const Replacement: NodeType = {
  ...replacement,
  properties: {
    ...replacement.properties,
    value: (value) => (isPlainObject(value) && "selector" in value ? "SelectorObject" : {}),
    targetSelectorType: typeOrEnum(SELECTOR_TYPES, true),
  },
}

const requiredActionFields: NodeType["required"] = (value) =>
  field(value, "parameters") === undefined ? ["type", "name"] : ["type", "name", "workflowId"]

const withParameters = (name: string): NodeType => {
  const action = base(name)
  return {
    ...action,
    properties: { ...action.properties, parameters: "ActionParameters" },
    required: requiredActionFields,
  }
}

export const Arazzo1_1Types: Readonly<Record<string, NodeType>> = {
  ...Arazzo1Types,
  Root,
  SourceDescriptions,
  AsyncAPISourceDescription,
  Parameter,
  ActionParameter,
  ActionParameters: { properties: {}, items: byReference("ActionParameter") },
  Step,
  CriterionObject,
  JSONPathExpression: expressionType("jsonpath", ["rfc9535", "draft-goessner-dispatch-jsonpath-00"]),
  XPathExpression: expressionType("xpath", ["xpath-31", "xpath-30", "xpath-20", "xpath-10"]),
  JSONPointerExpression: expressionType("jsonpointer", ["rfc6901"]),
  ExpressionType: {
    properties: { type: { type: "string", enum: SELECTOR_TYPES }, version: STRING },
    required: ["type", "version"],
  },
  SelectorObject,
  Outputs: { properties: {}, additionalProperties: (value) => (isPlainObject(value) ? "SelectorObject" : STRING) },
  Replacement,
  SuccessActionObject: withParameters("SuccessActionObject"),
  FailureActionObject: withParameters("FailureActionObject"),
}
