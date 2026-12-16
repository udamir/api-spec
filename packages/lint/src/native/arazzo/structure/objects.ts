// The object tables of the Arazzo Specification 1.0.1 and 1.1.0 ("Fixed Fields" of each object), by the kind of the
// object's position in the kind tree: the fields an object allows, which are required, their value types, the values a
// field may take, and the facts the field descriptions state beyond the table (non-empty lists, non-negative numbers).

/** The value type of a field: JSON types, `schema` (a JSON Schema: object or boolean), `any`, or a string or object. */
export type FieldType = "string" | "number" | "integer" | "array" | "object" | "schema" | "any" | "string-or-object"

/** One fixed field. */
export interface Field {
  readonly type: FieldType
  readonly required?: boolean
  /** The values a string field may take. */
  readonly values?: readonly string[]
  /** The list has at least one item. */
  readonly nonEmpty?: boolean
  /** The value is not negative. */
  readonly nonNegative?: boolean
  /** The type of every item of a list. */
  readonly items?: FieldType
  /** The type of every member of a map. */
  readonly members?: FieldType
}

/** The table of one object. */
export interface ObjectTable {
  /** The object's name as messages use it. */
  readonly name: string
  readonly fields: Readonly<Record<string, Field>>
  /** The object may be extended with `x-` members. */
  readonly extensions: boolean
  /** Fields that may not be set together. */
  readonly exclusive?: readonly (readonly [string, string])[]
}

const STRING: Field = { type: "string" }
const REQUIRED_STRING: Field = { type: "string", required: true }
const OBJECTS: Field = { type: "array", items: "object" }
const DESCRIBED = { summary: STRING, description: STRING }

/** The allowed `version` values of an Expression Type Object, by its `type` and the minor version. */
export const EXPRESSION_VERSIONS: readonly [
  Readonly<Record<string, readonly string[]>>,
  Readonly<Record<string, readonly string[]>>,
] = [
  { jsonpath: ["draft-goessner-dispatch-jsonpath-00"], xpath: ["xpath-30", "xpath-20", "xpath-10"] },
  {
    jsonpath: ["rfc9535", "draft-goessner-dispatch-jsonpath-00"],
    xpath: ["xpath-31", "xpath-30", "xpath-20", "xpath-10"],
    jsonpointer: ["rfc6901"],
  },
]

const SELECTOR_TYPES = ["jsonpath", "xpath", "jsonpointer"]

type Tables = Readonly<Record<string, ObjectTable>>

/** The description, its info and its source descriptions. */
const documentTables = (v11: boolean): Tables => ({
  "arazzo:Document": {
    name: "Document",
    extensions: true,
    fields: {
      arazzo: REQUIRED_STRING,
      ...(v11 ? { $self: STRING } : {}),
      info: { type: "object", required: true },
      sourceDescriptions: { type: "array", required: true, nonEmpty: true, items: "object" },
      workflows: { type: "array", required: true, nonEmpty: true, items: "object" },
      components: { type: "object" },
    },
  },
  "arazzo:Info": {
    name: "Info",
    extensions: true,
    fields: { title: REQUIRED_STRING, ...DESCRIBED, version: REQUIRED_STRING },
  },
  "arazzo:SourceDescription": {
    name: "Source description",
    extensions: true,
    fields: {
      name: REQUIRED_STRING,
      url: REQUIRED_STRING,
      type: { type: "string", values: v11 ? ["openapi", "asyncapi", "arazzo"] : ["openapi", "arazzo"] },
    },
  },
})

/** Workflows and steps. */
const workflowTables = (v11: boolean): Tables => {
  const outputs: Field = { type: "object", members: v11 ? "string-or-object" : "string" }
  return {
    "arazzo:Workflow": {
      name: "Workflow",
      extensions: true,
      fields: {
        workflowId: REQUIRED_STRING,
        ...DESCRIBED,
        inputs: { type: "schema" },
        dependsOn: { type: "array", items: "string" },
        steps: { type: "array", required: true, items: "object" },
        successActions: OBJECTS,
        failureActions: OBJECTS,
        outputs,
        parameters: OBJECTS,
      },
    },
    "arazzo:Step": {
      name: "Step",
      extensions: true,
      fields: {
        description: STRING,
        stepId: REQUIRED_STRING,
        operationId: STRING,
        operationPath: STRING,
        workflowId: STRING,
        parameters: OBJECTS,
        requestBody: { type: "object" },
        successCriteria: { type: "array", items: "object", nonEmpty: v11 },
        onSuccess: OBJECTS,
        onFailure: OBJECTS,
        outputs,
        ...(v11
          ? {
              channelPath: STRING,
              timeout: { type: "integer" },
              correlationId: STRING,
              action: { type: "string", values: ["send", "receive"] },
              dependsOn: { type: "array", items: "string" },
            }
          : {}),
      },
    },
  }
}

/** Parameters and actions. */
const actionTables = (v11: boolean): Tables => {
  const actionParameters = v11 ? { parameters: OBJECTS } : {}
  const actionTarget = { workflowId: STRING, stepId: STRING }
  const exclusive = [["stepId", "workflowId"]] as const
  return {
    "arazzo:Parameter": {
      name: "Parameter",
      extensions: true,
      fields: {
        name: REQUIRED_STRING,
        in: {
          type: "string",
          values: v11 ? ["path", "query", "querystring", "header", "cookie"] : ["path", "query", "header", "cookie"],
        },
        value: { type: "any", required: true },
      },
    },
    "arazzo:ActionParameter": {
      name: "Action parameter",
      extensions: true,
      fields: { name: REQUIRED_STRING, value: { type: "any", required: true } },
    },
    "arazzo:SuccessAction": {
      name: "Success action",
      extensions: true,
      exclusive,
      fields: {
        name: REQUIRED_STRING,
        type: { type: "string", required: true, values: ["end", "goto"] },
        ...actionTarget,
        ...actionParameters,
        criteria: OBJECTS,
      },
    },
    "arazzo:FailureAction": {
      name: "Failure action",
      extensions: true,
      exclusive,
      fields: {
        name: REQUIRED_STRING,
        type: { type: "string", required: true, values: ["end", "retry", "goto"] },
        ...actionTarget,
        ...actionParameters,
        retryAfter: { type: "number", nonNegative: true },
        retryLimit: { type: "integer", nonNegative: true },
        criteria: OBJECTS,
      },
    },
  }
}

/** Components, Reusable Objects, criteria and expression types. */
const componentTables = (v11: boolean): Tables => ({
  "arazzo:Components": {
    name: "Components",
    extensions: true,
    fields: {
      inputs: { type: "object", members: "schema" },
      parameters: { type: "object", members: "object" },
      successActions: { type: "object", members: "object" },
      failureActions: { type: "object", members: "object" },
    },
  },
  // "This object cannot be extended with additional properties"; its `value` is typed `string`, but the
  // specification's own example sets a number, so any value is accepted
  "arazzo:ReusableObject": {
    name: "Reusable object",
    extensions: false,
    fields: { reference: REQUIRED_STRING, value: { type: "any" } },
  },
  "arazzo:Criterion": {
    name: "Criterion",
    extensions: true,
    fields: {
      context: STRING,
      condition: REQUIRED_STRING,
      type: { type: "string-or-object", values: ["simple", "regex", "jsonpath", "xpath"] },
    },
  },
  "arazzo:ExpressionType": {
    name: "Expression type",
    extensions: true,
    fields: {
      type: { type: "string", required: true, values: v11 ? SELECTOR_TYPES : ["jsonpath", "xpath"] },
      version: REQUIRED_STRING,
    },
  },
})

/** Selectors, request bodies and payload replacements. */
const payloadTables = (v11: boolean): Tables => ({
  "arazzo:Selector": {
    name: "Selector",
    extensions: true,
    fields: {
      context: REQUIRED_STRING,
      selector: REQUIRED_STRING,
      type: { type: "string-or-object", required: true, values: SELECTOR_TYPES },
    },
  },
  "arazzo:RequestBody": {
    name: "Request body",
    extensions: true,
    fields: { contentType: STRING, payload: { type: "any" }, replacements: OBJECTS },
  },
  "arazzo:Replacement": {
    name: "Payload replacement",
    extensions: true,
    fields: {
      target: REQUIRED_STRING,
      ...(v11 ? { targetSelectorType: { type: "string-or-object", values: SELECTOR_TYPES } } : {}),
      value: { type: "any", required: true },
    },
  },
})

const tables = (v11: boolean): Tables => ({
  ...documentTables(v11),
  ...workflowTables(v11),
  ...actionTables(v11),
  ...componentTables(v11),
  ...payloadTables(v11),
})

const BY_MINOR = [tables(false), tables(true)] as const

/** The table of the object at a kind's position, in a minor version of the specification. */
export const tableOf = (kind: string, minor: 0 | 1): ObjectTable | undefined => BY_MINOR[minor][kind]

/** Every kind that has an object table. */
export const TABLE_KINDS: readonly string[] = Object.keys(BY_MINOR[1])

/** "All the fixed fields declared above are objects that MUST use keys that match the regular expression". */
export const COMPONENT_KEY = /^[a-zA-Z0-9.\-_]+$/u
