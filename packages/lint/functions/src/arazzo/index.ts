// `@api-spec/lint-functions/arazzo`: the Arazzo functions of @stoplight/spectral-rulesets 1.23.1 (`src/arazzo/functions`),
// a separate entry so that only a lint with `spectral:arazzo` loads them.

import type { RuleFunction } from "@api-spec/lint-core"
import { arazzoStepFailureActionsValidation, arazzoStepSuccessActionsValidation } from "./actions.ts"
import { arazzoStepOutputNamesValidation, arazzoWorkflowOutputNamesValidation } from "./outputs.ts"
import { arazzoStepParametersValidation } from "./parameters.ts"
import { arazzoStepRequestBodyValidation, arazzoStepSuccessCriteriaValidation, arazzoStepValidation } from "./steps.ts"
import { arazzoStepIdUniqueness, arazzoWorkflowDependsOnValidation, arazzoWorkflowIdUniqueness } from "./workflows.ts"

export { arazzoCriterionValidation } from "./criterion.ts"
export { createArazzoDocumentSchema, type ArazzoDocumentSchemas } from "./document-schema.ts"
export { arazzoRuntimeExpressionValidation } from "./runtime-expression.ts"
export {
  arazzoStepFailureActionsValidation,
  arazzoStepIdUniqueness,
  arazzoStepOutputNamesValidation,
  arazzoStepParametersValidation,
  arazzoStepRequestBodyValidation,
  arazzoStepSuccessActionsValidation,
  arazzoStepSuccessCriteriaValidation,
  arazzoStepValidation,
  arazzoWorkflowDependsOnValidation,
  arazzoWorkflowIdUniqueness,
  arazzoWorkflowOutputNamesValidation,
}

/** The rule functions of spectral-rulesets' Arazzo ruleset by name (`arazzoDocumentSchema`: `createArazzoDocumentSchema`). */
export const arazzoFunctions: Readonly<Record<string, RuleFunction>> = Object.freeze({
  arazzoStepFailureActionsValidation,
  arazzoStepIdUniqueness,
  arazzoStepOutputNamesValidation,
  arazzoStepParametersValidation,
  arazzoStepRequestBodyValidation,
  arazzoStepSuccessActionsValidation,
  arazzoStepSuccessCriteriaValidation,
  arazzoStepValidation,
  arazzoWorkflowDependsOnValidation,
  arazzoWorkflowIdUniqueness,
  arazzoWorkflowOutputNamesValidation,
})
