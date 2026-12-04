// The native Arazzo rules of stage C9 by canonical catalog id: the 29 Arazzo-only ports of Redocly CLI 2.87.0's Arazzo
// and Respect rules, the Arazzo part of `spec-querystring-parameters`, and the cross-format rules on Arazzo
// descriptions. Spectral's style rules (`workflow-workflowId`, `step-description`, ...) are served by their Spectral
// implementations (chapter 15: native behaviour Spectral's).

import type { NativeRuleImplementation } from "../schema/implementation.ts"
import { arazzoCrossRules } from "./cross.ts"
import {
  noStepRequestBodyWithWorkflowId,
  specActionMutuallyExclusiveFields,
  specQuerystringParameters,
  specStepMutuallyExclusiveFields,
  specStepParametersInRequired,
} from "./fields.ts"
import { outputsDefined, specNoInvalidRuntimeExpressions, specOutputsInvalidMapName } from "./outputs.ts"
import {
  specActionStepIdDefined,
  specActionWorkflowIdDefined,
  specStepDependsOnDefined,
  specStepWorkflowIdDefined,
  workflowDependsOn,
} from "./references.ts"
import {
  noCriteriaXpath,
  noXSecurityBothSchemeAndSchemeName,
  noXSecuritySchemeNameWithoutOpenapi,
  xSecuritySchemeNameReference,
  xSecuritySchemeRequiredValues,
} from "./respect.ts"
import {
  sourceDescriptionsNotEmpty,
  sourceDescriptionType,
  specSourceDescriptionsDefined,
  specStepOperationIdResolved,
} from "./sources.ts"
import {
  criteriaUnique,
  parametersUnique,
  requestBodyReplacementsUnique,
  sourceDescriptionNameUnique,
  stepIdUnique,
  stepOnFailureUnique,
  stepOnSuccessUnique,
  workflowIdUnique,
} from "./unique.ts"

export const arazzoRules: Readonly<Record<string, NativeRuleImplementation>> = {
  "workflowId-unique": workflowIdUnique,
  "stepId-unique": stepIdUnique,
  "workflow-dependsOn": workflowDependsOn,
  "sourceDescription-type": sourceDescriptionType,
  "sourceDescription-name-unique": sourceDescriptionNameUnique,
  "sourceDescriptions-not-empty": sourceDescriptionsNotEmpty,
  "outputs-defined": outputsDefined,
  "spec-outputs-invalid-map-name": specOutputsInvalidMapName,
  "spec-no-invalid-runtime-expressions": specNoInvalidRuntimeExpressions,
  "parameters-unique": parametersUnique,
  "step-onFailure-unique": stepOnFailureUnique,
  "step-onSuccess-unique": stepOnSuccessUnique,
  "spec-action-mutually-exclusive-fields": specActionMutuallyExclusiveFields,
  "spec-action-stepId-defined": specActionStepIdDefined,
  "spec-action-workflowId-defined": specActionWorkflowIdDefined,
  "spec-sourceDescriptions-defined": specSourceDescriptionsDefined,
  "spec-step-mutually-exclusive-fields": specStepMutuallyExclusiveFields,
  "spec-step-workflowId-defined": specStepWorkflowIdDefined,
  "spec-step-operationId-resolved": specStepOperationIdResolved,
  "spec-step-parameters-in-required": specStepParametersInRequired,
  "spec-step-dependsOn-defined": specStepDependsOnDefined,
  "no-step-requestBody-with-workflowId": noStepRequestBodyWithWorkflowId,
  "criteria-unique": criteriaUnique,
  "no-criteria-xpath": noCriteriaXpath,
  "requestBody-replacements-unique": requestBodyReplacementsUnique,
  "no-x-security-both-scheme-and-scheme-name": noXSecurityBothSchemeAndSchemeName,
  "no-x-security-scheme-name-without-openapi": noXSecuritySchemeNameWithoutOpenapi,
  "x-security-scheme-name-reference": xSecuritySchemeNameReference,
  "x-security-scheme-required-values": xSecuritySchemeRequiredValues,
  "spec-querystring-parameters": specQuerystringParameters,
  ...arazzoCrossRules,
}
