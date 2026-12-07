// spectral-rulesets' `arazzoStepFailureActionsValidation` and `arazzoStepSuccessActionsValidation`: the combined
// actions of every step (workflow and step actions, reusable objects resolved) must have unique names, resolvable
// references, existing `workflowId` / `stepId` targets that are not both given, and valid criteria.

import type { FunctionResult, JsonPath, RuleFunction } from "../../../core/index.ts"
import { getAllFailureActions, getAllSuccessActions, type Entry } from "./combine.ts"
import { arazzoCriterionValidation } from "./criterion.ts"
import { list, member, show, text } from "./js.ts"
import { arazzoRuntimeExpressionValidation } from "./runtime-expression.ts"

interface Flavour {
  readonly name: string
  readonly member: "onFailure" | "onSuccess"
  /** `failure` or `success`, as the messages name the actions. */
  readonly word: string
  readonly combine: (step: unknown, workflow: unknown, spec: unknown) => Entry[]
  /** The name without its `masked-…` prefixes, as each function strips them. */
  readonly originalName: (name: string) => string
  readonly invalidPrefix: string
  readonly missingPrefix: string
  /** The action types whose `workflowId` and `stepId` are checked. */
  readonly jumps: readonly string[]
}

interface At {
  readonly spec: unknown
  readonly workflow: unknown
  readonly path: JsonPath
  readonly results: FunctionResult[]
}

const sourceNamed = (spec: unknown, workflowId: string): boolean => {
  const sources = member(spec, "sourceDescriptions")
  if (sources === null || sources === undefined) return false
  return list(sources).some((source) => member(source, "name") === workflowId.split(".")[1])
}

const checkWorkflowId = (workflowId: unknown, at: At): void => {
  const id = text(workflowId)
  if (id.startsWith("$")) {
    if (!arazzoRuntimeExpressionValidation(id, at.spec) || !sourceNamed(at.spec, id))
      at.results.push({
        message: `"workflowId" "${id}" is not a valid reference or does not exist in sourceDescriptions.`,
        path: at.path,
      })
  } else if (!list(member(at.spec, "workflows")).some((workflow) => member(workflow, "workflowId") === id))
    at.results.push({
      message: `"workflowId" "${id}" does not exist within the local Arazzo Document workflows.`,
      path: at.path,
    })
}

const checkJump = (action: Entry, at: At): void => {
  const workflowId = member(action, "workflowId")
  const stepId = member(action, "stepId")
  if (workflowId != null) checkWorkflowId(workflowId, at)
  if (stepId != null && !list(member(at.workflow, "steps")).some((step) => member(step, "stepId") === stepId))
    at.results.push({
      message: `"stepId" "${show(stepId)}" does not exist within the current workflow.`,
      path: at.path,
    })
  if (workflowId != null && stepId != null)
    at.results.push({
      message: `"workflowId" and "stepId" are mutually exclusive and cannot be specified together.`,
      path: at.path,
    })
}

const checkNames = (flavour: Flavour, name: string, seen: Set<string>, at: At): void => {
  const original = flavour.originalName(name)
  if (seen.has(original))
    at.results.push({
      message: `"${original}" must be unique within the combined ${flavour.word} actions.`,
      path: at.path,
    })
  else seen.add(original)
  if (name.startsWith(flavour.invalidPrefix))
    at.results.push({
      message: `Invalid runtime expression for reusable action reference: "${original}".`,
      path: at.path,
    })
  if (name.startsWith(flavour.missingPrefix))
    at.results.push({ message: `Non-existing reusable action reference: "${original}".`, path: at.path })
  if (name.startsWith("masked-duplicate-"))
    at.results.push({ message: `Duplicate ${flavour.word} action name: "${original}".`, path: at.path })
}

const checkAction = (flavour: Flavour, action: Entry, seen: Set<string>, at: At): void => {
  checkNames(flavour, text(member(action, "name")), seen, at)
  const type = member(action, "type")
  if (typeof type === "string" && flavour.jumps.includes(type)) checkJump(action, at)
  const criteria = member(action, "criteria")
  if (Array.isArray(criteria))
    list(criteria).forEach((criterion, index) => {
      at.results.push(...arazzoCriterionValidation(criterion, [...at.path, "criteria", index], at.spec))
    })
}

const checkSteps = (flavour: Flavour, spec: unknown, workflow: unknown, workflowIndex: number): FunctionResult[] => {
  const results: FunctionResult[] = []
  const steps = member(workflow, "steps")
  if (!Array.isArray(steps)) return results
  list(steps).forEach((step, stepIndex) => {
    const seen = new Set<string>()
    flavour.combine(step, workflow, spec).forEach((action, actionIndex) => {
      const path = ["workflows", workflowIndex, "steps", stepIndex, flavour.member, actionIndex]
      checkAction(flavour, action, seen, { spec, workflow, path, results })
    })
  })
  return results
}

const actionsValidation = (flavour: Flavour): RuleFunction => {
  const fn: RuleFunction = (target) => {
    const workflows = member(target, "workflows")
    if (!Array.isArray(workflows)) return []
    return list(workflows).flatMap((workflow, index) => checkSteps(flavour, target, workflow, index))
  }
  Object.defineProperty(fn, "name", { value: flavour.name })
  return fn
}

const FAILURE_INVALID = "masked-invalid-reusable-failure-action-reference-"
const FAILURE_MISSING = "masked-non-existing-failure-action-reference-"
const SUCCESS_MASKS =
  /^(masked-(invalid-reusable-success-action-reference-|non-existing-success-action-reference-|duplicate-))/

export const arazzoStepFailureActionsValidation: RuleFunction = actionsValidation({
  name: "arazzoStepFailureActionsValidation",
  member: "onFailure",
  word: "failure",
  combine: getAllFailureActions,
  originalName: (name) =>
    name.replace(FAILURE_INVALID, "").replace(FAILURE_MISSING, "").replace("masked-duplicate-", ""),
  invalidPrefix: FAILURE_INVALID,
  missingPrefix: FAILURE_MISSING,
  jumps: ["goto", "retry"],
})

export const arazzoStepSuccessActionsValidation: RuleFunction = actionsValidation({
  name: "arazzoStepSuccessActionsValidation",
  member: "onSuccess",
  word: "success",
  combine: getAllSuccessActions,
  originalName: (name) => name.replace(SUCCESS_MASKS, ""),
  invalidPrefix: "masked-invalid-reusable-success-action-reference-",
  missingPrefix: "masked-non-existing-success-action-reference-",
  jumps: ["goto"],
})
