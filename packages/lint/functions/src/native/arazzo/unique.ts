// Uniqueness rules: `workflowId-unique`, `stepId-unique`, `sourceDescription-name-unique`, `parameters-unique`,
// `step-onSuccess-unique`, `step-onFailure-unique`, `criteria-unique`, `requestBody-replacements-unique` (Redocly CLI
// 2.87.0 `rules/arazzo`, MIT, see NOTICE). The Redocly profile keeps Redocly's quirks (a missing `stepId` ends the
// check of its workflow, a duplicate `workflowId` is reported below a member named by the id, an item without `name`
// and `reference` makes later such items duplicates); natively those are fixed (D-60).

import { quote } from "../messages.ts"
import { arazzoRule, itemsOf, member, say, text, type Out, type Report, type Visit } from "./support.ts"

const truthy = (value: unknown): boolean => Boolean(value)

export const workflowIdUnique = arazzoRule({
  name: "workflowId-unique",
  docs: "arazzo/workflowid-unique",
  run: ({ redocly, report }) => {
    const seen = new Set<unknown>()
    return {
      visitors: {
        Workflow: ({ node, path }) => {
          const id = member(node, "workflowId")
          if (!truthy(id)) return
          if (seen.has(id))
            report({
              message: say(
                redocly,
                "Every workflow must have a unique `workflowId`.",
                `Workflow ID ${quote(id)} is not unique`,
              ),
              path: [...path, redocly ? text(id) : "workflowId"],
            })
          seen.add(id)
        },
      },
    }
  },
})

export const stepIdUnique = arazzoRule({
  name: "stepId-unique",
  docs: "arazzo/stepid-unique",
  run: ({ redocly, report }) => ({
    visitors: {
      Workflow: ({ node, path }) => {
        const steps = member(node, "steps")
        if (!Array.isArray(steps)) return
        const seen = new Set<unknown>()
        for (const step of steps) {
          const id = member(step, "stepId")
          if (!truthy(id)) {
            if (redocly) return
            continue
          }
          if (seen.has(id))
            report({
              message: say(
                redocly,
                "The `stepId` must be unique amongst all steps described in the workflow.",
                `Step ID ${quote(id)} is not unique`,
              ),
              path: [...path, "steps", steps.indexOf(step)],
            })
          seen.add(id)
        }
      },
    },
  }),
})

export const sourceDescriptionNameUnique = arazzoRule({
  name: "sourceDescription-name-unique",
  docs: "arazzo/sourcedescription-name-unique",
  run: ({ redocly, report }) => {
    const seen = new Set<string>()
    return {
      visitors: {
        SourceDescriptions: ({ node, path }) => {
          const list = itemsOf(node)
          for (const source of list) {
            const name = member(source, "name")
            if (typeof name !== "string") continue
            if (seen.has(name))
              report({
                message: say(
                  redocly,
                  "The `name` must be unique amongst all SourceDescriptions.",
                  `Source description name ${quote(name)} is not unique`,
                ),
                path: [...path, list.indexOf(source)],
              })
            seen.add(name)
          }
        },
      },
    }
  },
})

interface ListWording {
  readonly name: string
  readonly reference: string
  readonly nativeName: (value: unknown) => string
  readonly nativeReference: (value: unknown) => string
}

/** Redocly's check of a list of items named by `name` or `reference` (parameters, actions). */
const checkNamedList = (list: readonly unknown[], at: Visit, words: ListWording, { redocly, report }: Out) => {
  const seen = new Set<unknown>()
  for (const item of list) {
    const name = member(item, "name")
    const reference = member(item, "reference")
    const path = [...at.path, list.indexOf(item)]
    if (seen.has(name) && (redocly || name !== undefined))
      report({ message: say(redocly, words.name, words.nativeName(name)), path })
    if (seen.has(reference) && (redocly || reference !== undefined))
      report({ message: say(redocly, words.reference, words.nativeReference(reference)), path })
    seen.add(name ?? reference)
  }
}

const PARAMETERS: ListWording = {
  name: "The parameter `name` must be unique amongst listed parameters.",
  reference: "The parameter `reference` must be unique amongst listed parameters.",
  nativeName: (name) => `Parameter ${quote(name)} is not unique`,
  nativeReference: (reference) => `Parameter reference ${quote(reference)} is not unique`,
}

export const parametersUnique = arazzoRule({
  name: "parameters-unique",
  docs: "arazzo/parameters-unique",
  run: ({ redocly, report }) => {
    const check = (visit: Visit): void => checkNamedList(itemsOf(visit.node), visit, PARAMETERS, { redocly, report })
    return { visitors: { Parameters: check, ActionParameters: check } }
  },
})

const actionsUnique = (field: "onSuccess" | "onFailure", type: string) =>
  arazzoRule({
    name: `step-${field}-unique`,
    docs: `arazzo/step-${field.toLowerCase()}-unique`,
    run: ({ redocly, report }) => ({
      visitors: {
        [type]: (visit: Visit) => {
          // natively the list is named as written (`onSuccess`, or a workflow's `successActions`)
          const list = quote(String(visit.key))
          const words: ListWording = {
            name: `The action \`name\` must be unique amongst listed \`${field}\` actions.`,
            reference: `The action \`reference\` must be unique amongst listed \`${field}\` actions.`,
            nativeName: (name) => `Action ${quote(name)} is not unique in ${list}`,
            nativeReference: (reference) => `Action reference ${quote(reference)} is not unique in ${list}`,
          }
          checkNamedList(itemsOf(visit.node), visit, words, { redocly, report })
        },
      },
    }),
  })

export const stepOnSuccessUnique = actionsUnique("onSuccess", "OnSuccessActionList")
export const stepOnFailureUnique = actionsUnique("onFailure", "OnFailureActionList")

/** Repeated items of a criteria list (as JSON text, Redocly's `JSON.stringify`). */
const checkCriteria = (list: unknown, at: Visit, field: string, found: { message: string; report: Report }): void => {
  if (!Array.isArray(list)) return
  const seen = new Set<string | undefined>()
  for (const criterion of list) {
    const key = JSON.stringify(criterion) as string | undefined
    if (seen.has(key)) found.report({ message: found.message, path: [...at.path, field, list.indexOf(criterion)] })
    else seen.add(key)
  }
}

export const criteriaUnique = arazzoRule({
  name: "criteria-unique",
  docs: "arazzo/criteria-unique",
  run: ({ redocly, report }) => {
    const action = (kind: string) => (visit: Visit) =>
      checkCriteria(member(visit.node, "criteria"), visit, "criteria", {
        message: say(redocly, `The ${kind} criteria items must be unique.`, `${kind} criterion is not unique`),
        report,
      })
    return {
      visitors: {
        FailureActionObject: action("FailureAction"),
        SuccessActionObject: action("SuccessAction"),
        Step: (visit) =>
          checkCriteria(member(visit.node, "successCriteria"), visit, "successCriteria", {
            message: say(redocly, "The Step SuccessCriteria items must be unique.", "Success criterion is not unique"),
            report,
          }),
      },
    }
  },
})

export const requestBodyReplacementsUnique = arazzoRule({
  name: "requestBody-replacements-unique",
  docs: "arazzo/requestbody-replacements-unique",
  run: ({ redocly, report }) => {
    const seen = new Set<unknown>()
    return {
      visitors: {
        Step: { leave: () => seen.clear() },
        RequestBody: ({ node, path }) => {
          const replacements = member(node, "replacements")
          if (!truthy(replacements)) return
          const list = itemsOf(replacements)
          for (const replacement of list) {
            if (replacement === null || replacement === undefined) continue
            const target = member(replacement, "target")
            if (seen.has(target))
              report({
                message: say(
                  redocly,
                  "Every `replacement` in `requestBody` must be unique.",
                  `Replacement target ${quote(target)} is not unique`,
                ),
                path: [...path, "replacements", list.indexOf(replacement), "target"],
              })
            seen.add(target)
          }
        },
      },
    }
  },
})
