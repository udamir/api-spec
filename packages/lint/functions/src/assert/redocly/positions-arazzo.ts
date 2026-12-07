// Redocly's Arazzo node types (Redocly CLI 2.87.0 `types/arazzo.ts`, `types/arazzo1_1.ts`, MIT, see NOTICE) placed on
// fast-lint's Arazzo model (`@api-spec/lint-model` `tree-arazzo.ts`): a type is a model kind (`Step` → `arazzo:Step`), a
// member the model does not make a node (`Outputs` → `outputs` of a workflow or step), or one told apart by its value
// (`OpenAPISourceDescription` → a source description whose `type` is `openapi`). One table serves Arazzo 1.0 and 1.1
// (Redocly's `arazzo1` and `arazzo1_1` share their rules, `getMajorSpecVersion`); 1.1 types occur in 1.1 documents.

import type { TypePosition, TypeTable } from "./positions-types.ts"

const A = (name: string): string => `arazzo:${name}`

const kindOf = (name: string): TypePosition => ({ kinds: [A(name)] })

const member = (holders: readonly string[], ...paths: string[]): TypePosition => ({
  kinds: holders.map(A),
  members: paths.map((path) => path.split("/")),
})

const typeOf = (value: unknown): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, "type") : undefined

const source = (accepts: (type: unknown) => boolean): TypePosition => ({
  ...member(["Document"], "sourceDescriptions/*"),
  accepts: (value) => accepts(typeOf(value)),
})

const isObject = (value: unknown): boolean => typeof value === "object" && value !== null && !Array.isArray(value)

const criterionType = (accepts: (type: unknown) => boolean): TypePosition => ({
  ...member(["Criterion"], "type"),
  accepts: (value) => isObject(value) && accepts(typeOf(value)),
})

const SELECTOR_HOLDERS = ["Criterion", "Selector", "Replacement"] as const

const expression = (type: string): TypePosition => ({
  ...member([...SELECTOR_HOLDERS], "type", "targetSelectorType"),
  accepts: (value) => isObject(value) && typeOf(value) === type,
})

const flow = (name: string): TypePosition => member(["Workflow", "Step"], `x-security/*/scheme/flows/${name}`)

export const ARAZZO: TypeTable = {
  Root: kindOf("Document"),
  Info: kindOf("Info"),
  SourceDescriptions: member(["Document"], "sourceDescriptions"),
  OpenAPISourceDescription: source((type) => type === "openapi"),
  AsyncAPISourceDescription: source((type) => type === "asyncapi"),
  ArazzoSourceDescription: source((type) => type !== "openapi" && type !== "asyncapi"),
  Workflows: member(["Document"], "workflows"),
  Workflow: kindOf("Workflow"),
  Steps: member(["Workflow"], "steps"),
  Step: kindOf("Step"),
  Parameters: member(["Workflow", "Step"], "parameters"),
  Parameter: kindOf("Parameter"),
  ActionParameters: member(["SuccessAction", "FailureAction"], "parameters"),
  ActionParameter: kindOf("ActionParameter"),
  ReusableObject: kindOf("ReusableObject"),
  RequestBody: kindOf("RequestBody"),
  Replacement: kindOf("Replacement"),
  Outputs: member(["Workflow", "Step"], "outputs"),
  CriterionObject: kindOf("Criterion"),
  JSONPathCriterion: criterionType((type) => type === "jsonpath"),
  XPathCriterion: criterionType((type) => type !== "jsonpath"),
  JSONPathExpression: expression("jsonpath"),
  XPathExpression: expression("xpath"),
  JSONPointerExpression: expression("jsonpointer"),
  SelectorObject: kindOf("Selector"),
  SuccessActionObject: kindOf("SuccessAction"),
  FailureActionObject: kindOf("FailureAction"),
  OnSuccessActionList: member(["Workflow", "Step"], "successActions", "onSuccess"),
  OnFailureActionList: member(["Workflow", "Step"], "failureActions", "onFailure"),
  ExtendedOperation: member(["Step"], "x-operation"),
  ExtendedSecurityList: member(["Workflow", "Step"], "x-security"),
  ExtendedSecurity: member(["Workflow", "Step"], "x-security/*"),
  SecurityScheme: member(["Workflow", "Step"], "x-security/*/scheme"),
  OAuth2Flows: member(["Workflow", "Step"], "x-security/*/scheme/flows"),
  ImplicitFlow: flow("implicit"),
  PasswordFlow: flow("password"),
  ClientCredentials: flow("clientCredentials"),
  AuthorizationCode: flow("authorizationCode"),
  DeviceAuthorization: flow("deviceAuthorization"),
  Components: kindOf("Components"),
  NamedInputs: member(["Components"], "inputs"),
  NamedParameters: member(["Components"], "parameters"),
  NamedSuccessActions: member(["Components"], "successActions"),
  NamedFailureActions: member(["Components"], "failureActions"),
  Schema: kindOf("Schema"),
  SchemaProperties: member(["Schema"], "properties"),
  PatternProperties: member(["Schema"], "patternProperties"),
  DependentRequired: member(["Schema"], "dependentRequired"),
  Discriminator: member(["Schema"], "discriminator"),
  DiscriminatorMapping: member(["Schema"], "discriminator/mapping"),
  Xml: member(["Schema"], "xml"),
  ExternalDocs: member(["Schema"], "externalDocs"),
}

/** The Redocly type names of Arazzo model kinds whose names differ. */
export const ARAZZO_RENAMED: Readonly<Record<string, string>> = {
  Criterion: "CriterionObject",
  SuccessAction: "SuccessActionObject",
  FailureAction: "FailureActionObject",
  Selector: "SelectorObject",
}
