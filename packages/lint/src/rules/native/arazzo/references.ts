// Reference rules: `spec-action-stepId-defined`, `spec-action-workflowId-defined`, `spec-step-workflowId-defined`,
// `spec-step-dependsOn-defined` and `workflow-dependsOn` (Redocly CLI 2.87.0 `rules/arazzo`, `rules/utils.ts`
// `validateWorkflowIdDefined`, MIT, see NOTICE). `workflow-dependsOn` natively also reports dependency cycles (chapter
// 15: merged with vacuum's `arazzo-dependency`; option `cycles`).

import type { JsonPath } from "../../../core/index.ts"
import { notDefined, notUnique, quote } from "../messages.ts"
import { arazzoRule, itemsOf, member, say, text, type Out, type Report, type Visit } from "./support.ts"

interface Defined {
  sources: readonly unknown[]
  workflows: readonly unknown[]
}

/** Redocly's `validateWorkflowIdDefined`. */
const checkWorkflowId = (id: unknown, path: JsonPath, defined: Defined, { redocly, report }: Out): void => {
  if (typeof id !== "string") return
  const at = [...path, "workflowId"]
  if (id.startsWith("$sourceDescriptions.")) {
    const [, source, workflow] = id.split(".")
    const type = defined.sources.find((item) => member(item, "name") === source)
    const sourceType = member(type, "type")
    if (!source || !workflow)
      report({
        message: say(
          redocly,
          `The reference \`${id}\` must have the form \`$sourceDescriptions.<name>.<workflowId>\`.`,
          `Reference ${quote(id)} does not have the form "$sourceDescriptions.<name>.<workflowId>"`,
        ),
        path: at,
      })
    else if (Boolean(sourceType) && sourceType !== "arazzo")
      report({
        message: say(
          redocly,
          `The source description \`${source}\` must have the \`arazzo\` type to contain workflows.`,
          `Source description ${quote(source)} is not of type "arazzo" and has no workflows`,
        ),
        path: at,
      })
    return
  }
  if (!defined.workflows.some((workflow) => member(workflow, "workflowId") === id))
    report({
      message: say(
        redocly,
        `The workflow \`${id}\` is not defined in \`workflows\`.`,
        notDefined("Workflow", id, '"workflows"'),
      ),
      path: at,
    })
}

/** The visitors that record the source descriptions and workflows (walked before every step and action). */
const definitions = (defined: Defined) => ({
  SourceDescriptions: ({ node }: Visit) => {
    defined.sources = itemsOf(node)
  },
  Workflows: ({ node }: Visit) => {
    defined.workflows = itemsOf(node)
  },
})

export const specActionWorkflowIdDefined = arazzoRule({
  name: "spec-action-workflowId-defined",
  docs: "arazzo/spec-action-workflowid-defined",
  run: ({ redocly, report }) => {
    const defined: Defined = { sources: [], workflows: [] }
    const action = ({ node, path }: Visit): void => {
      if (member(node, "type") !== "end")
        checkWorkflowId(member(node, "workflowId"), path, defined, { redocly, report })
    }
    return { visitors: { ...definitions(defined), SuccessActionObject: action, FailureActionObject: action } }
  },
})

export const specStepWorkflowIdDefined = arazzoRule({
  name: "spec-step-workflowId-defined",
  docs: "arazzo/spec-step-workflowid-defined",
  run: ({ redocly, report }) => {
    const defined: Defined = { sources: [], workflows: [] }
    return {
      visitors: {
        ...definitions(defined),
        Step: ({ node, path }) => checkWorkflowId(member(node, "workflowId"), path, defined, { redocly, report }),
      },
    }
  },
})

export const specActionStepIdDefined = arazzoRule({
  name: "spec-action-stepId-defined",
  docs: "arazzo/spec-action-stepid-defined",
  nested: [
    "Step",
    "OnSuccessActionList",
    "OnFailureActionList",
    "SuccessActionObject",
    "FailureActionObject",
    "ReusableObject",
  ],
  run: ({ redocly, report }) => {
    const reusable = new Map<string, unknown>()
    const deferred: (() => void)[] = []
    let steps: Set<unknown> | undefined
    const defer = (find: () => unknown, path: JsonPath): void => {
      const ids = steps
      if (ids === undefined) return
      deferred.push(() => {
        const action = find()
        const id = member(action, "stepId")
        if (member(action, "type") === "end" || typeof id !== "string" || ids.has(id)) return
        report({
          message: say(
            redocly,
            `The \`stepId\` "${id}" must reference a step defined in the current workflow.`,
            notDefined("Step", id, "the workflow"),
          ),
          path,
        })
      })
    }
    const named =
      (kind: string) =>
      ({ node, key }: Visit): void => {
        if (steps === undefined) reusable.set(`$components.${kind}.${String(key)}`, node)
      }
    const action = (visit: Visit): void => {
      if (steps === undefined) return
      defer(() => visit.node, [...visit.path, "stepId"])
    }
    return {
      visitors: {
        Workflow: { enter: () => (steps = new Set()), leave: () => (steps = undefined) },
        Step: ({ node }) => steps?.add(member(node, "stepId")),
        SuccessActionObject: (visit) => {
          named("successActions")(visit)
          action(visit)
        },
        FailureActionObject: (visit) => {
          named("failureActions")(visit)
          action(visit)
        },
        ReusableObject: ({ node, path }) =>
          defer(() => reusable.get(text(member(node, "reference"))), [...path, "reference"]),
      },
      end: () => {
        for (const check of deferred) check()
      },
    }
  },
})

const WORKFLOW_STEP = /^\$workflows\.(.+?)\.steps\.(.+)$/
const SOURCE_STEP = /^\$sourceDescriptions\..+\..+\.steps\..+$/

const hasStep = (workflow: unknown, id: string): boolean =>
  itemsOf(member(workflow, "steps")).some((step) => member(step, "stepId") === id)

const dependencyMessage = (dependency: string, workflows: readonly unknown[], current: unknown, redocly: boolean) => {
  const reference = WORKFLOW_STEP.exec(dependency)
  if (reference !== null) {
    const [, workflowId = "", stepId = ""] = reference
    const workflow = workflows.find((item) => member(item, "workflowId") === workflowId)
    if (workflow === undefined)
      return say(
        redocly,
        `The workflow \`${workflowId}\` is not defined in \`workflows\`.`,
        notDefined("Workflow", workflowId, '"workflows"'),
      )
    if (hasStep(workflow, stepId)) return undefined
    return say(
      redocly,
      `The step \`${stepId}\` is not defined in the workflow \`${workflowId}\`.`,
      notDefined("Step", stepId, `workflow ${quote(workflowId)}`),
    )
  }
  if (hasStep(current, dependency) || SOURCE_STEP.test(dependency)) return undefined
  if (dependency.startsWith("$"))
    return say(
      redocly,
      `The value \`${dependency}\` must be a \`stepId\` of the current workflow, or have the form \`$workflows.<workflowId>.steps.<stepId>\` or \`$sourceDescriptions.<name>.<workflowId>.steps.<stepId>\`.`,
      `Step dependency ${quote(dependency)} is not a step ID or a "$workflows.<workflowId>.steps.<stepId>" reference`,
    )
  return say(
    redocly,
    `The step \`${dependency}\` is not defined in the current workflow.`,
    notDefined("Step", dependency, "the workflow"),
  )
}

/**
 * Step `dependsOn` is new in Arazzo 1.1: natively the rule checks 1.1 descriptions; the Redocly profile checks every
 * description, as Redocly does when the rule is configured (its presets enable it in the 1.1 section only).
 */
export const specStepDependsOnDefined = arazzoRule({
  name: "spec-step-dependsOn-defined",
  docs: "arazzo/spec-step-dependson-defined",
  run: ({ redocly, version, report }) => {
    let workflows: readonly unknown[] = []
    let current: unknown
    return {
      visitors: {
        Workflows: ({ node }) => (workflows = itemsOf(node)),
        Workflow: ({ node }) => (current = node),
        Step: ({ node, path }) => {
          const dependsOn = member(node, "dependsOn")
          if ((!redocly && version === "arazzo1") || !Array.isArray(dependsOn)) return
          dependsOn.forEach((dependency: unknown, index) => {
            if (typeof dependency !== "string") return
            const message = dependencyMessage(dependency, workflows, current, redocly)
            if (message !== undefined) report({ message, path: [...path, "dependsOn", index] })
          })
        },
      },
    }
  },
})

/** The local workflow ids a workflow depends on, by id. */
const dependencyGraph = (workflows: readonly unknown[]): Map<unknown, readonly unknown[]> =>
  new Map(workflows.map((workflow) => [member(workflow, "workflowId"), itemsOf(member(workflow, "dependsOn"))]))

const reaches = (graph: Map<unknown, readonly unknown[]>, from: unknown, to: unknown): boolean => {
  const seen = new Set<unknown>()
  const stack = [from]
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    if (next === to) return true
    if (seen.has(next)) continue
    seen.add(next)
    stack.push(...(graph.get(next) ?? []))
  }
  return false
}

/** Native: each dependency through which a workflow depends on itself. */
const reportCycles = (workflows: readonly unknown[], report: Report, paths: Map<unknown, JsonPath>): void => {
  const graph = dependencyGraph(workflows)
  for (const [id, dependencies] of graph)
    dependencies.forEach((dependency, index) => {
      const path = paths.get(id)
      if (path !== undefined && graph.has(dependency) && reaches(graph, dependency, id))
        report({
          message: `Workflow ${quote(id)} depends on itself through ${quote(dependency)}`,
          path: [...path, "dependsOn", index],
        })
    })
}

interface Known {
  readonly sources: ReadonlySet<unknown>
  readonly ids: ReadonlySet<unknown>
}

/** Redocly's check of one workflow dependency: a defined source description, or a defined workflow. */
const checkDependency = (item: string, path: JsonPath, known: Known, { redocly, report }: Out): void => {
  if (item.startsWith("$sourceDescriptions.")) {
    const source = item.split(".")[1]
    if (!known.sources.has(source))
      report({
        message: say(
          redocly,
          `SourceDescription ${String(source)} must be defined in sourceDescriptions.`,
          notDefined("Source description", source, '"sourceDescriptions"'),
        ),
        path,
      })
  }
  if (!item.startsWith("$sourceDescriptions") && !known.ids.has(item))
    report({
      message: say(
        redocly,
        `Workflow ${item} must be defined in workflows.`,
        notDefined("Workflow", item, '"workflows"'),
      ),
      path,
    })
}

export const workflowDependsOn = arazzoRule({
  name: "workflow-dependsOn",
  docs: "arazzo/workflow-dependson",
  defaults: { cycles: true },
  pins: { redocly: { cycles: false }, spectral: { cycles: false }, vacuum: { cycles: true } },
  run: ({ redocly, options, report }) => {
    const sources = new Set<unknown>()
    const ids = new Set<unknown>()
    let workflows: readonly unknown[] = []
    const paths = new Map<unknown, JsonPath>()
    const known: Known = { sources, ids }
    return {
      visitors: {
        SourceDescriptions: ({ node }) => itemsOf(node).forEach((source) => sources.add(member(source, "name"))),
        Workflows: ({ node }) => {
          workflows = itemsOf(node)
          for (const workflow of workflows) ids.add(member(workflow, "workflowId"))
        },
        Workflow: {
          leave: ({ node, path }) => {
            paths.set(member(node, "workflowId"), path)
            const dependsOn = itemsOf(member(node, "dependsOn"))
            const seen = new Set<unknown>()
            dependsOn.forEach((item, position) => {
              if (typeof item !== "string") return
              checkDependency(item, [...path, "dependsOn", dependsOn.indexOf(item)], known, { redocly, report })
              if (seen.has(item))
                report({
                  message: say(
                    redocly,
                    "Every workflow in dependsOn must be unique.",
                    notUnique("Workflow dependency", item),
                  ),
                  path: redocly ? [...path, "dependsOn"] : [...path, "dependsOn", position],
                })
              seen.add(item)
            })
          },
        },
      },
      end: () => {
        if (!redocly && options["cycles"] === true) reportCycles(workflows, report, paths)
      },
    }
  },
})
