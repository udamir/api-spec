// spectral:arazzo (@stoplight/spectral-rulesets 1.23.1 `src/arazzo/index.ts`, Apache-2.0, Copyright 2018 Stoplight,
// Inc.): the ruleset's documentation URL, formats and 22 rules, with functions named instead of imported.

import { arazzo1_0 } from "../../../model/index.ts"
import type { RuleDefinition, RulesetDefinition } from "../../builtin/types.ts"

/** A rule of the ruleset's first group: an Arazzo function on `given`, severity error, message `{{error}}`. */
const check = (description: string, fn: string, given = "$", message: string | null = "{{error}}"): RuleDefinition => ({
  description,
  ...(message === null ? {} : { message }),
  severity: 0,
  given,
  // oxlint-disable-next-line unicorn/no-thenable -- Spectral's rule member `then`
  then: { function: fn },
})

export const ARAZZO_DEFINITION: RulesetDefinition = {
  documentationUrl: "https://meta.stoplight.io/docs/spectral/docs/reference/arazzo-rules.md",
  formats: [arazzo1_0],
  rules: {
    "arazzo-document-schema": check("Arazzo Document must be valid against the Arazzo schema.", "arazzoDocumentSchema"),
    "arazzo-workflowId-unique": check('Every workflow must have unique "workflowId".', "arazzoWorkflowIdUniqueness"),
    "arazzo-workflow-output-validation": check(
      "Every workflow output must have unique name and its value must be a valid runtime expression.",
      "arazzoWorkflowOutputNamesValidation",
    ),
    "arazzo-workflow-stepId-unique": check(
      'Every step must have unique "stepId".',
      "arazzoStepIdUniqueness",
      "$.workflows[*]",
    ),
    "arazzo-step-output-validation": check(
      "Every step output must have unique name and its value must be a valid runtime expression.",
      "arazzoStepOutputNamesValidation",
    ),
    "arazzo-step-parameters-validation": check(
      "Step parameters and workflow parameters must valid.",
      "arazzoStepParametersValidation",
    ),
    "arazzo-step-failure-actions-validation": check(
      'Every failure action must have a unique "name", and the fields "workflowId" and "stepId" are mutually exclusive.',
      "arazzoStepFailureActionsValidation",
    ),
    "arazzo-step-success-actions-validation": check(
      'Every success action must have a unique "name", and the fields "workflowId" and "stepId" are mutually exclusive.',
      "arazzoStepSuccessActionsValidation",
    ),
    "arazzo-workflow-depends-on-validation": check(
      "Every workflow dependency must be valid.",
      "arazzoWorkflowDependsOnValidation",
      "$",
      null,
    ),
    "arazzo-step-success-criteria-validation": check(
      "Every success criteria must have a valid context, conditions, and types.",
      "arazzoStepSuccessCriteriaValidation",
      "$.workflows[*]",
    ),
    "arazzo-step-request-body-validation": check(
      "Every step request body must have a valid `contentType` and use of runtime expressions.",
      "arazzoStepRequestBodyValidation",
      "$",
      null,
    ),
    "arazzo-step-validation": check(
      'Every step must have a valid "stepId" and an valid "operationId" or "operationPath" or "workflowId".',
      "arazzoStepValidation",
      "$",
      null,
    ),
    "arazzo-no-script-tags-in-markdown": {
      description: 'Markdown descriptions must not have "<script>" tags.',
      given: "$..[description,title]",
      // oxlint-disable-next-line unicorn/no-thenable -- Spectral's rule member `then`
      then: { function: "pattern", functionOptions: { notMatch: "<script" } },
    },
    "arazzo-info-description": {
      description: 'Info "description" should be present and non-empty string.',
      severity: "warn",
      given: "$",
      // oxlint-disable-next-line unicorn/no-thenable -- Spectral's rule member `then`
      then: { field: "info.description", function: "truthy" },
    },
    "arazzo-info-summary": {
      description: 'Info "summary" is recommended be present and be a non-empty string.',
      severity: "hint",
      given: "$",
      // oxlint-disable-next-line unicorn/no-thenable -- Spectral's rule member `then`
      then: { field: "info.summary", function: "truthy" },
    },
    "arazzo-source-descriptions-type": {
      description: 'Source Description "type" should be present.',
      severity: "warn",
      given: "$.sourceDescriptions[*]",
      // oxlint-disable-next-line unicorn/no-thenable -- Spectral's rule member `then`
      then: { field: "type", function: "truthy" },
    },
    "arazzo-workflow-workflowId": {
      description: 'Workflow "workflowId" should follow the pattern "^[A-Za-z0-9_\\-]+$".',
      severity: "warn",
      given: "$.workflows[*]",
      // oxlint-disable-next-line unicorn/no-thenable -- Spectral's rule member `then`
      then: { field: "workflowId", function: "pattern", functionOptions: { match: "^[A-Za-z0-9_\\-]+$" } },
    },
    "arazzo-workflow-description": {
      description: 'Workflow "description" should be present and non-empty string.',
      severity: "warn",
      given: "$.workflows[*]",
      // oxlint-disable-next-line unicorn/no-thenable -- Spectral's rule member `then`
      then: { field: "description", function: "truthy" },
    },
    "arazzo-workflow-summary": {
      description: 'Workflow "summary" should be present and non-empty string.',
      severity: "hint",
      given: "$.workflows[*]",
      // oxlint-disable-next-line unicorn/no-thenable -- Spectral's rule member `then`
      then: { field: "summary", function: "truthy" },
    },
    "arazzo-step-description": {
      description: 'Step "description" should be present and non-empty string.',
      severity: "warn",
      given: "$.workflows[*].steps[*]",
      // oxlint-disable-next-line unicorn/no-thenable -- Spectral's rule member `then`
      then: { field: "description", function: "truthy" },
    },
    "arazzo-step-stepId": {
      description: 'Step "stepId" should follow the pattern "^[A-Za-z0-9_\\-]+$".',
      severity: "warn",
      given: "$.workflows[*].steps[*]",
      // oxlint-disable-next-line unicorn/no-thenable -- Spectral's rule member `then`
      then: { field: "stepId", function: "pattern", functionOptions: { match: "^[A-Za-z0-9_\\-]+$" } },
    },
    "arazzo-step-operationPath": {
      description: 'It is recommended to use "operationId" rather than "operationPath".',
      severity: "hint",
      given: "$.workflows[*].steps[*]",
      // oxlint-disable-next-line unicorn/no-thenable -- Spectral's rule member `then`
      then: { field: "operationPath", function: "falsy" },
    },
  },
}
