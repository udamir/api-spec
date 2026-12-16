// `depends-on-declared`: every `dependsOn` entry names something the description declares. A workflow's entries
// "MUST be a workflowId": a workflow of this document, or `$sourceDescriptions.<name>.<workflowId>` with `<name>` a
// declared source description (Workflow Object). A 1.1 step's entries are a step of its workflow, `$workflows.<id>.
// steps.<stepId>` of another workflow of this document, or `$sourceDescriptions.<name>.<workflowId>.steps.<stepId>`
// (Step Object).

import { getArray, getString, isPlainObject, type NodeView, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { groupOf, rootOf, sourcesByName, stepIds, workflowById, workflowIds } from "../support.ts"

const SOURCE = /^\$sourceDescriptions\.([^.]+)\./u
const OTHER_WORKFLOW = /^\$workflows\.([^.]+)\.steps\.(.+)$/su

/** True when a source description of the entry's `$sourceDescriptions.<name>.` prefix is declared. */
const sourceDeclared = (root: unknown, entry: string): boolean => {
  const name = SOURCE.exec(entry)?.[1]
  return name !== undefined && sourcesByName(root).has(name)
}

const workflowEntryDeclared = (root: unknown, entry: string): boolean =>
  entry.startsWith("$") ? sourceDeclared(root, entry) : workflowIds(root).has(entry)

const stepEntryDeclared = (root: unknown, node: NodeView, entry: string): boolean => {
  if (entry.startsWith("$sourceDescriptions.")) return sourceDeclared(root, entry)
  const other = OTHER_WORKFLOW.exec(entry)
  if (other !== null) return stepIds(workflowById(root, groupOf(other, 1))).has(groupOf(other, 2))
  return !entry.startsWith("$") && stepIds(node.parent("arazzo:Workflow")?.value).has(entry)
}

const visit = (node: NodeView, ctx: RuleContext<undefined>): void => {
  const root = rootOf(node)
  const step = node.kind === "arazzo:Step"
  const id = getString(node.value, step ? "stepId" : "workflowId")
  const subject = `${step ? "Step" : "Workflow"}${id === undefined ? "" : ` ${quote(id)}`}`
  for (const [index, entry] of (getArray(node.value, "dependsOn") ?? []).entries()) {
    if (typeof entry !== "string") continue
    const declared = step ? stepEntryDeclared(root, node, entry) : workflowEntryDeclared(root, entry)
    if (!declared)
      ctx.report({
        path: ["dependsOn", index],
        message: `${subject} depends on ${quote(entry)}, which is not declared`,
      })
  }
}

export const dependsOnDeclared = defineNativeRule({
  id: "depends-on-declared",
  category: "refs",
  families: ["arazzo"],
  recommended: true,
  summary: "Workflows and steps depend only on declared workflows and steps",
  rule: { kinds: ["arazzo:Workflow", "arazzo:Step"], when: (node) => isPlainObject(node.value), visit },
  examples: [
    {
      kind: "invalid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - { workflowId: buy, dependsOn: [login], steps: [{ stepId: a, operationId: x }] }\n",
      messages: ['Workflow "buy" depends on "login", which is not declared'],
    },
    {
      kind: "valid",
      document:
        "arazzo: 1.1.0\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }, { name: auth, url: auth.arazzo.yaml, type: arazzo }]\nworkflows:\n  - { workflowId: login, steps: [{ stepId: token, operationId: x }] }\n  - workflowId: buy\n    dependsOn: [login, $sourceDescriptions.auth.refresh]\n    steps:\n      - { stepId: a, operationId: y, dependsOn: [$workflows.login.steps.token] }\n      - { stepId: b, operationId: z, dependsOn: [a] }\n",
    },
  ],
})
