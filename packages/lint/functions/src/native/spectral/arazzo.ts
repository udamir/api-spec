// Arazzo style rules of Spectral's `spectral:arazzo` (spectral-rulesets 1.23.1, Apache-2.0) on workflows and steps,
// ported natively: `workflow-workflowId`, `workflow-description`, `workflow-summary`, `step-description`,
// `step-stepId` and `step-operationPath`. Like Spectral's, they run on Arazzo 1.0 documents.

import type { NativeRuleRequest } from "../types.ts"
import { arazzo1_0 } from "@aspec/lint-model"
import { missing } from "../messages.ts"
import { placesAt, type Place } from "./resolved.ts"
import { documentRule, fieldOf, implementation, optionsOf, regExpOption, requireTruthy, type Run } from "./support.ts"

const ARAZZO = ["arazzo"] as const
const WORKFLOWS = ["workflows", "*"]
const STEPS = ["workflows", "*", "steps", "*"]

/** A rule that checks each place `steps` reach. */
const placeRule = (
  name: string,
  steps: readonly string[],
  check: (run: Run, place: Place) => void,
  options: Readonly<Record<string, unknown>> = {},
) =>
  documentRule({
    name,
    families: ARAZZO,
    formats: [arazzo1_0],
    options,
    check: (run) => {
      for (const place of placesAt(run.root, run.document, steps)) check(run, place)
    },
    positions: [{ steps, check }],
  })

/** A member that must be truthy. */
const truthyMember = (name: string, steps: readonly string[], subject: string, field: string) =>
  implementation(ARAZZO, {}, () =>
    placeRule(name, steps, (run, place) => {
      requireTruthy(run, place, field, missing(subject, field))
    }),
  )

export const workflowDescription = truthyMember("workflow-description", WORKFLOWS, "Workflow", "description")
export const workflowSummary = truthyMember("workflow-summary", WORKFLOWS, "Workflow", "summary")
export const stepDescription = truthyMember("step-description", STEPS, "Step", "description")

const ID_DEFAULTS = { pattern: "^[A-Za-z0-9_\\-]+$" }

/** An id that must match the `pattern` option (a string id; others are not checked, as Spectral's `pattern`). */
const idPattern = (name: string, steps: readonly string[], subject: string, field: string) =>
  implementation(ARAZZO, ID_DEFAULTS, (request: NativeRuleRequest) => {
    const options = optionsOf(request, ID_DEFAULTS)
    const pattern = regExpOption(name, "pattern", options["pattern"])
    const message = `${subject} ID #{{print("value")}} does not match "${String(options["pattern"])}"`
    return placeRule(
      name,
      steps,
      (run, place) => {
        const id = fieldOf(run, place, field)
        pattern.lastIndex = 0
        if (typeof id.value === "string" && !pattern.test(id.value)) run.report(id.path, message)
      },
      options,
    )
  })

export const workflowWorkflowId = idPattern("workflow-workflowId", WORKFLOWS, "Workflow", "workflowId")
export const stepStepId = idPattern("step-stepId", STEPS, "Step", "stepId")

export const stepOperationPath = implementation(ARAZZO, {}, () =>
  placeRule("step-operationPath", STEPS, (run, place) => {
    const path = fieldOf(run, place, "operationPath")
    if (path.value) run.report(path.path, 'Step has "operationPath"; use "operationId"')
  }),
)
