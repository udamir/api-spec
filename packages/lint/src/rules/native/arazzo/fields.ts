// Field rules of steps, actions and parameters: `spec-action-mutually-exclusive-fields`,
// `spec-step-mutually-exclusive-fields`, `no-step-requestBody-with-workflowId`, `spec-step-parameters-in-required` and
// the Arazzo part of `spec-querystring-parameters` (Redocly CLI 2.87.0 `rules/arazzo`, `rules/utils.ts`
// `resolveArazzoParameters`, MIT, see NOTICE). `in: querystring` is new in Arazzo 1.1, so the querystring check runs
// natively on 1.1 descriptions; the Redocly profile runs it on every description, as Redocly does when configured.

import { isPlainObject, type JsonPath } from "../../../core/index.ts"
import { quote, quoteList } from "../messages.ts"
import { arazzoRule, itemsOf, member, say, type Out, type Report, type Visit } from "./support.ts"

const exclusive = (subject: string, used: readonly string[]): string =>
  used.length === 2
    ? `${subject} has both ${quote(used[0])} and ${quote(used[1])}`
    : `${subject} has ${quoteList(used, "and")}, which exclude each other`

const reportExclusive = (path: JsonPath, used: readonly string[], message: string, report: Report): void => {
  const [first = path, ...rest] = used.map((field) => [...path, field])
  report({ message, path: first, onKey: true, related: rest })
}

const has = (value: unknown, field: string): boolean => isPlainObject(value) && Object.hasOwn(value, field)

export const specActionMutuallyExclusiveFields = arazzoRule({
  name: "spec-action-mutually-exclusive-fields",
  docs: "arazzo/spec-action-mutually-exclusive-fields",
  run: ({ redocly, report }) => {
    const action = ({ node, path }: Visit): void => {
      if (!has(node, "stepId") || !has(node, "workflowId")) return
      const message = say(
        redocly,
        "An action can only use one of the following mutually exclusive fields: `stepId`, `workflowId`.",
        exclusive("Action", ["stepId", "workflowId"]),
      )
      reportExclusive(path, ["stepId", "workflowId"], message, report)
    }
    return { visitors: { SuccessActionObject: action, FailureActionObject: action } }
  },
})

const STEP_TARGETS = ["x-operation", "operationId", "operationPath", "channelPath", "workflowId"]

export const specStepMutuallyExclusiveFields = arazzoRule({
  name: "spec-step-mutually-exclusive-fields",
  docs: "arazzo/spec-step-mutually-exclusive-fields",
  run: ({ redocly, report }) => ({
    visitors: {
      Step: ({ node, path }) => {
        const used = STEP_TARGETS.filter((field) => has(node, field))
        if (used.length < 2) return
        const message = say(
          redocly,
          `A step can only use one of the following mutually exclusive fields: ${used.map((field) => `\`${field}\``).join(", ")}.`,
          exclusive("Step", used),
        )
        reportExclusive(path, used, message, report)
      },
    },
  }),
})

export const noStepRequestBodyWithWorkflowId = arazzoRule({
  name: "no-step-requestBody-with-workflowId",
  docs: "arazzo/no-step-requestbody-with-workflowid",
  run: ({ redocly, report }) => ({
    visitors: {
      Step: ({ node, path }) => {
        if (member(node, "workflowId") === undefined || member(node, "requestBody") === undefined) return
        report({
          message: say(
            redocly,
            "The `requestBody` of a step that uses `workflowId` is not passed to the workflow. Use `parameters` to pass inputs to the workflow.",
            'Step with "workflowId" has a "requestBody"; the workflow does not receive it',
          ),
          path: [...path, "requestBody"],
          onKey: true,
        })
      },
    },
  }),
})

/** Redocly's `resolveArazzoParameters`: a Reusable Object's parameter from `components.parameters`. */
const resolveParameters = (parameters: unknown, reusable: unknown): unknown[] =>
  itemsOf(parameters).map((parameter) => {
    const reference = member(parameter, "reference")
    if (typeof reference !== "string") return parameter
    return isPlainObject(reusable) ? reusable[reference.replace("$components.parameters.", "")] : undefined
  })

export const specStepParametersInRequired = arazzoRule({
  name: "spec-step-parameters-in-required",
  docs: "arazzo/spec-step-parameters-in-required",
  run: ({ redocly, report }) => {
    let reusable: unknown
    const check = (parameters: unknown, path: JsonPath, vendor: string, owner: string): void => {
      resolveParameters(parameters, reusable).forEach((parameter, index) => {
        if (!isPlainObject(parameter) || parameter["in"] !== undefined) return
        const name = parameter["name"]
        const subject = name === undefined ? `${owner} parameter` : `${owner} parameter ${quote(name)}`
        report({
          message: say(redocly, vendor, `${subject} has no "in"`),
          path: [...path, "parameters", index],
        })
      })
    }
    return {
      visitors: {
        Root: ({ node }) => (reusable = member(member(node, "components"), "parameters")),
        Workflow: ({ node, path }) => {
          const steps = member(node, "steps")
          if (!Array.isArray(steps) || steps.every((step: unknown) => member(step, "workflowId") !== undefined)) return
          check(
            member(node, "parameters"),
            path,
            "A workflow parameter must define the `in` field, unless all steps of the workflow use `workflowId`.",
            "Workflow",
          )
        },
        Step: ({ node, path }) => {
          if (member(node, "workflowId") !== undefined) return
          check(
            member(node, "parameters"),
            path,
            "A step parameter must define the `in` field, unless the step uses `workflowId`.",
            "Step",
          )
        },
      },
    }
  },
})

const QUERYSTRING_TWICE =
  "Parameters with `in: querystring` should be defined only once per step, including the parameters of its workflow."
const QUERYSTRING_WITH_QUERY =
  "Parameters with `in: querystring` cannot be used together with `in: query` in the same step, including the parameters of its workflow."
const QUERY_WITH_QUERYSTRING =
  "Parameters with `in: query` cannot be used together with `in: querystring` in the same step, including the parameters of its workflow."

const checkQuerystring = (
  inherited: readonly unknown[],
  parameters: readonly unknown[],
  path: JsonPath,
  { redocly, report }: Out,
) => {
  let query = inherited.some((parameter) => member(parameter, "in") === "query")
  let querystring = inherited.some((parameter) => member(parameter, "in") === "querystring")
  parameters.forEach((parameter, index) => {
    const at = [...path, "parameters", index]
    const where = member(parameter, "in")
    const name = quote(member(parameter, "name"))
    if (where === "querystring") {
      if (querystring)
        report({
          message: say(redocly, QUERYSTRING_TWICE, `Parameter ${name} is a second "querystring" parameter`),
          path: at,
        })
      if (query)
        report({
          message: say(
            redocly,
            QUERYSTRING_WITH_QUERY,
            `Parameter ${name} in "querystring" is used with "query" parameters`,
          ),
          path: at,
        })
      querystring = true
    }
    if (where === "query") {
      if (querystring)
        report({
          message: say(
            redocly,
            QUERY_WITH_QUERYSTRING,
            `Parameter ${name} in "query" is used with a "querystring" parameter`,
          ),
          path: at,
        })
      query = true
    }
  })
}

export const specQuerystringParameters = arazzoRule({
  name: "spec-querystring-parameters",
  docs: "arazzo/spec-querystring-parameters",
  run: ({ redocly, version, report }) => {
    let reusable: unknown
    let workflowParameters: unknown[] = []
    // natively a 1.1 check; Redocly runs it on every description it is configured for
    const on = redocly || version === "arazzo1_1"
    return {
      visitors: {
        Root: ({ node }) => (reusable = member(member(node, "components"), "parameters")),
        Workflow: ({ node, path }) => {
          workflowParameters = resolveParameters(member(node, "parameters"), reusable)
          if (on) checkQuerystring([], workflowParameters, path, { redocly, report })
        },
        Step: ({ node, path }) => {
          if (!on || Boolean(member(node, "workflowId"))) return
          const parameters = resolveParameters(member(node, "parameters"), reusable)
          // a step parameter replaces the workflow parameter with the same `name` and `in`
          const inherited = workflowParameters.filter(
            (outer) =>
              !parameters.some(
                (own) => member(own, "name") === member(outer, "name") && member(own, "in") === member(outer, "in"),
              ),
          )
          checkQuerystring(inherited, parameters, path, { redocly, report })
        },
      },
    }
  },
})
