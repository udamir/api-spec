// `action-target-declared`: a success or failure action goes to something the description declares. Its `stepId`
// "MUST be within the current workflow" (the workflow whose step or workflow-level list holds the action, inline or as
// a Reusable Object of `components`); its `workflowId` names a workflow of this document, or is
// `$sourceDescriptions.<name>.<workflowId>` with `<name>` a declared source description (Success Action Object,
// Failure Action Object). A component action's `workflowId` is checked where it is declared, its `stepId` where a
// workflow uses it.

import { getString, isPlainObject, type JsonObject, type NodeView, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { componentOf, componentReference, objectOf, rootOf, sourcesByName, stepIds, workflowIds } from "../support.ts"

type Ctx = RuleContext<undefined>

const SOURCE = /^\$sourceDescriptions\.([^.]+)\./u

const actionSubject = (action: JsonObject): string => {
  const name = getString(action, "name")
  return name === undefined ? "Action" : `Action ${quote(name)}`
}

const checkStep = (ctx: Ctx, action: JsonObject, workflow: unknown, path: (string | number)[]): void => {
  const step = getString(action, "stepId")
  if (step === undefined || stepIds(workflow).has(step)) return
  const id = getString(workflow, "workflowId")
  ctx.report({
    path,
    message: `${actionSubject(action)} goes to step ${quote(step)}, which ${id === undefined ? "its workflow" : `workflow ${quote(id)}`} does not have`,
  })
}

const checkWorkflow = (ctx: Ctx, root: unknown, action: JsonObject): void => {
  const target = getString(action, "workflowId")
  if (target === undefined) return
  const name = SOURCE.exec(target)?.[1]
  const declared = target.startsWith("$")
    ? name !== undefined && sourcesByName(root).has(name)
    : workflowIds(root).has(target)
  if (!declared)
    ctx.report({
      path: ["workflowId"],
      message: `${actionSubject(action)} goes to workflow ${quote(target)}, which is not declared`,
    })
}

const visit = (node: NodeView, ctx: Ctx): void => {
  const value = objectOf(node)
  const root = rootOf(node)
  const workflow = node.parent("arazzo:Workflow")?.value
  if (node.kind === "arazzo:ReusableObject") {
    const named = componentReference(value["reference"])
    const action = componentOf(root, value["reference"])
    if (workflow !== undefined && action !== undefined && named?.type !== "parameters")
      checkStep(ctx, action, workflow, [])
    return
  }
  if (workflow !== undefined) checkStep(ctx, value, workflow, ["stepId"])
  checkWorkflow(ctx, root, value)
}

export const actionTargetDeclared = defineNativeRule({
  id: "action-target-declared",
  category: "refs",
  families: ["arazzo"],
  recommended: true,
  summary: "Success and failure actions go to declared steps and workflows",
  rule: {
    kinds: ["arazzo:SuccessAction", "arazzo:FailureAction", "arazzo:ReusableObject"],
    when: (node) => isPlainObject(node.value),
    visit,
  },
  examples: [
    {
      kind: "invalid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - workflowId: buy\n    steps: [{ stepId: find, operationId: x, onSuccess: [{ name: next, type: goto, stepId: pay }] }]\n",
      messages: ['Action "next" goes to step "pay", which workflow "buy" does not have'],
    },
    {
      kind: "valid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - workflowId: buy\n    steps:\n      - { stepId: find, operationId: x, onSuccess: [{ name: next, type: goto, stepId: pay }] }\n      - { stepId: pay, operationId: y, onFailure: [{ name: again, type: goto, workflowId: buy }] }\n",
    },
  ],
})
