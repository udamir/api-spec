// spectral-rulesets' Arazzo functions on steps: `arazzoStepValidation` (source descriptions present, `operationId`,
// `operationPath` and `workflowId` naming one of them), `arazzoStepRequestBodyValidation` (content type, runtime
// expressions in the payload and replacements) and `arazzoStepSuccessCriteriaValidation` (every criterion valid).

import type { FunctionResult, JsonPath, RuleFunction } from "../../../core/index.ts"
import { arazzoCriterionValidation } from "./criterion.ts"
import { list, member, show, text, truthy } from "./js.ts"
import { arazzoRuntimeExpressionValidation } from "./runtime-expression.ts"

const OPERATION_PATH = /^\{\$sourceDescriptions\.[a-zA-Z0-9_-]+\.(url)\}#.+$/

const MIME_TYPE =
  /^(application|audio|font|example|image|message|model|multipart|text|video)\/[a-zA-Z0-9!#$&^_.+-]{1,127}$/

interface StepAt {
  readonly spec: unknown
  readonly names: ReadonlySet<unknown>
  readonly step: unknown
  readonly path: JsonPath
  readonly results: FunctionResult[]
}

/** `operationId` or `workflowId` written as a runtime expression: valid, naming a known source description. */
const checkExpressionId = (field: "operationId" | "workflowId", value: string, at: StepAt): void => {
  const stepId = show(member(at.step, "stepId"))
  const path = [...at.path, field]
  const valid =
    field === "operationId"
      ? arazzoRuntimeExpressionValidation(value, at.spec)
      : arazzoRuntimeExpressionValidation(value)
  if (!valid) at.results.push({ message: `Runtime expression "${value}" is invalid in step "${stepId}".`, path })
  const source = value.split(".")[1]
  if (!at.names.has(source))
    at.results.push({
      message: `Source description "${show(source)}" not found for ${field} "${value}" in step "${stepId}".`,
      path,
    })
}

const checkOperationPath = (operationPath: unknown, at: StepAt): void => {
  const path = [...at.path, "operationPath"]
  if (!OPERATION_PATH.test(show(operationPath))) {
    at.results.push({
      message: `OperationPath "${show(operationPath)}" must be a valid runtime expression following the format "{$sourceDescriptions.<name>.url}#<json-pointer>".`,
      path,
    })
    return
  }
  const source = text(operationPath).split(".")[1]
  if (!at.names.has(source))
    at.results.push({
      message: `Source description "${show(source)}" not found for operationPath "${show(operationPath)}" in step "${show(member(at.step, "stepId"))}".`,
      path,
    })
}

const checkStep = (at: StepAt): void => {
  const operationId = member(at.step, "operationId")
  const operationPath = member(at.step, "operationPath")
  const workflowId = member(at.step, "workflowId")
  if (operationId != null && text(operationId).startsWith("$")) checkExpressionId("operationId", text(operationId), at)
  if (operationPath != null) checkOperationPath(operationPath, at)
  if (workflowId != null && text(workflowId).startsWith("$")) checkExpressionId("workflowId", text(workflowId), at)
}

export const arazzoStepValidation: RuleFunction = function arazzoStepValidation(target) {
  const sources = member(target, "sourceDescriptions")
  if (!Array.isArray(sources) || sources.length === 0)
    return [{ message: "sourceDescriptions is missing in the Arazzo Specification.", path: ["sourceDescriptions"] }]
  const names = new Set(list(sources).map((source) => member(source, "name")))
  const results: FunctionResult[] = []
  list(member(target, "workflows")).forEach((workflow, workflowIndex) => {
    const steps = member(workflow, "steps")
    if (!Array.isArray(steps)) return
    list(steps).forEach((step, stepIndex) => {
      checkStep({ spec: target, names, step, path: ["workflows", workflowIndex, "steps", stepIndex], results })
    })
  })
  return results
}

/** A string starting with `$` that is not a valid runtime expression for the workflow. */
const isInvalidExpression = (value: unknown, spec: unknown, workflowIndex: number): boolean =>
  truthy(value) &&
  typeof value === "string" &&
  value.startsWith("$") &&
  !arazzoRuntimeExpressionValidation(value, spec, workflowIndex)

const checkRequestBody = (body: unknown, spec: unknown, workflowIndex: number, path: JsonPath): FunctionResult[] => {
  const results: FunctionResult[] = []
  const contentType = member(body, "contentType")
  if (contentType != null && !MIME_TYPE.test(show(contentType)))
    results.push({ message: `Invalid MIME type in contentType: ${show(contentType)}`, path: [...path, "contentType"] })
  const payload = member(body, "payload")
  if (isInvalidExpression(payload, spec, workflowIndex))
    results.push({ message: `Invalid runtime expression in payload: ${show(payload)}`, path: [...path, "payload"] })
  const replacements = member(body, "replacements")
  if (!Array.isArray(replacements)) return results
  list(replacements).forEach((replacement, index) => {
    const at = [...path, "replacements", index]
    if (!truthy(member(replacement, "target")))
      results.push({ message: `"target" is required in Payload Replacement.`, path: [...at, "target"] })
    const value = member(replacement, "value")
    if (isInvalidExpression(value, spec, workflowIndex))
      results.push({
        message: `Invalid runtime expression in replacement value: ${show(value)}`,
        path: [...at, "value"],
      })
  })
  return results
}

export const arazzoStepRequestBodyValidation: RuleFunction = function arazzoStepRequestBodyValidation(target) {
  const workflows = member(target, "workflows")
  if (!Array.isArray(workflows)) return []
  return list(workflows).flatMap((workflow, workflowIndex) =>
    list(member(workflow, "steps")).flatMap((step, stepIndex) => {
      const body = member(step, "requestBody")
      if (!truthy(body)) return []
      return checkRequestBody(body, target, workflowIndex, [
        "workflows",
        workflowIndex,
        "steps",
        stepIndex,
        "requestBody",
      ])
    }),
  )
}

export const arazzoStepSuccessCriteriaValidation: RuleFunction = function arazzoStepSuccessCriteriaValidation(target) {
  const workflows = member(target, "workflows")
  if (!Array.isArray(workflows)) return []
  return list(workflows).flatMap((workflow, workflowIndex) => {
    const steps = member(workflow, "steps")
    if (!Array.isArray(steps)) return []
    return list(steps).flatMap((step, stepIndex) => {
      const criteria = member(step, "successCriteria")
      if (!Array.isArray(criteria)) return []
      return list(criteria).flatMap((criterion, index) =>
        arazzoCriterionValidation(
          criterion,
          ["workflows", workflowIndex, "steps", stepIndex, "successCriteria", index],
          target,
        ),
      )
    })
  })
}
