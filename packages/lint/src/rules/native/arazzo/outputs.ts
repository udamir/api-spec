// Output and expression rules: `outputs-defined`, `spec-outputs-invalid-map-name` and
// `spec-no-invalid-runtime-expressions` (Redocly CLI 2.87.0 `rules/arazzo`, MIT, see NOTICE). References to outputs
// are checked when the walk ends, against the outputs of every workflow and the steps of the referencing workflow (a
// reusable object in components against the steps of every workflow).

import type { JsonPath } from "../../../core/index.ts"
import { noMatch, notDefined, quote } from "../messages.ts"
import { isRuntimeExpression } from "./expressions.ts"
import { arazzoRule, entriesOf, member, say, type Out, type Visit } from "./support.ts"

/** `Object.keys` as Redocly calls it on any value (a string's indices, nothing for other primitives). */
const keysOf = (value: unknown): string[] =>
  (typeof value === "object" && value !== null) || typeof value === "string" ? Object.keys(value) : []

interface OutputScope {
  readonly kind: "Workflow" | "Step"
  readonly pattern: RegExp
  readonly defined: ReadonlyMap<unknown, readonly string[]>
}

const WORKFLOW_OUTPUT = /\$workflows\.([^.\s]+)\.outputs\.([^.\s}\]#]+)/g
const STEP_OUTPUT = /\$steps\.([^.\s]+)\.outputs\.([^.\s}\]#]+)/g

const matchOutputs = (value: string, scope: OutputScope, path: JsonPath, { redocly, report }: Out): void => {
  const pattern = new RegExp(scope.pattern.source, "g")
  for (const [full, id = "", key = ""] of value.matchAll(pattern)) {
    const keys = scope.defined.get(id)
    const owner = scope.kind.toLowerCase()
    if (keys === undefined)
      report({
        message: say(
          redocly,
          `${scope.kind} "${id}" referenced in runtime expression "${full}" is not defined or has no outputs.`,
          `${scope.kind} ${quote(id)} in ${quote(full)} is not defined or has no outputs`,
        ),
        path,
      })
    else if (!keys.includes(key))
      report({
        message: say(
          redocly,
          `Output key "${key}" is not defined in ${owner} "${id}". Available outputs: [ ${keys.join(", ")} ].`,
          notDefined("Output", key, `${owner} ${quote(id)}`),
        ),
        path,
      })
  }
}

interface Collected {
  readonly workflows: Map<unknown, readonly string[]>
  readonly allSteps: Map<unknown, string[]>
  steps: Map<unknown, readonly string[]> | undefined
}

/** The deferred check of every string below a value. */
const checkValue = (value: unknown, path: JsonPath, scopes: readonly OutputScope[], out: Out) => {
  if (typeof value === "string") for (const scope of scopes) matchOutputs(value, scope, path, out)
  else if (Array.isArray(value))
    value.forEach((item: unknown, index) => checkValue(item, [...path, index], scopes, out))
  else for (const [key, item] of entriesOf(value)) checkValue(item, [...path, key], scopes, out)
}

const collectStep = (collected: Collected, step: unknown): void => {
  const outputs = member(step, "outputs")
  if (!outputs || collected.steps === undefined) return
  const keys = keysOf(outputs)
  const id = member(step, "stepId")
  collected.steps.set(id, keys)
  const known = collected.allSteps.get(id) ?? []
  collected.allSteps.set(id, [...known, ...keys.filter((key) => !known.includes(key))])
}

export const outputsDefined = arazzoRule({
  name: "outputs-defined",
  docs: "arazzo/outputs-defined",
  nested: ["Step"],
  run: ({ redocly, report }) => {
    const collected: Collected = { workflows: new Map(), allSteps: new Map(), steps: undefined }
    const deferred: (() => void)[] = []
    const defer = (value: unknown, path: JsonPath): void => {
      const steps = collected.steps ?? collected.allSteps
      deferred.push(() =>
        checkValue(
          value,
          // Redocly's `location.child([])` of a string value ends its pointer with "/"
          typeof value === "string" && redocly ? [...path, ""] : path,
          [
            { kind: "Workflow", pattern: WORKFLOW_OUTPUT, defined: collected.workflows },
            { kind: "Step", pattern: STEP_OUTPUT, defined: steps },
          ],
          { redocly, report },
        ),
      )
    }
    const whole = ({ node, path }: Visit): void => defer(node, path)
    return {
      visitors: {
        Workflow: {
          enter: ({ node }) => {
            collected.steps = new Map()
            const outputs = member(node, "outputs")
            if (outputs) collected.workflows.set(member(node, "workflowId"), keysOf(outputs))
          },
          leave: () => (collected.steps = undefined),
        },
        Step: ({ node }) => collectStep(collected, node),
        Parameters: whole,
        ActionParameters: whole,
        RequestBody: whole,
        CriterionObject: ({ node, path }) => defer(member(node, "condition"), path),
        Outputs: whole,
        ExtendedSecurity: whole,
        ExtendedOperation: whole,
      },
      end: () => {
        for (const task of deferred) task()
      },
    }
  },
})

const OUTPUT_NAME = /^[a-zA-Z0-9.\-_]+$/

export const specOutputsInvalidMapName = arazzoRule({
  name: "spec-outputs-invalid-map-name",
  docs: "arazzo/spec-outputs-invalid-map-name",
  run: ({ redocly, report }) => ({
    visitors: {
      Outputs: ({ node, path }) => {
        for (const name of keysOf(node))
          if (!OUTPUT_NAME.test(name))
            report({
              message: say(
                redocly,
                `The output name "${name}" does not match the regular expression "^[a-zA-Z0-9\\.\\-_]+$".`,
                noMatch("Output name", name, "^[a-zA-Z0-9._-]+$"),
              ),
              path: [...path, name],
              onKey: true,
            })
      },
    },
  }),
})

/** An expression embedded in a string (`{$sourceDescriptions.<name>.url}#/paths/...`); `{orderId}` is none. */
const EMBEDDED = /\{\s*(\$[^{}]*)\}/g

const embedded = (value: string): string[] =>
  Array.from(value.matchAll(EMBEDDED), ([, expression = ""]) => expression.trimEnd())

export const specNoInvalidRuntimeExpressions = arazzoRule({
  name: "spec-no-invalid-runtime-expressions",
  docs: "arazzo/spec-no-invalid-runtime-expressions",
  run: ({ redocly, version, report }) => {
    const check = (value: unknown, path: JsonPath): void => {
      if (typeof value !== "string" || isRuntimeExpression(value, version)) return
      report({
        message: say(
          redocly,
          `\`${value}\` is not a valid runtime expression.`,
          `Runtime expression ${quote(value)} is not valid`,
        ),
        path,
      })
    }
    const field = (name: string) => (visit: Visit) => check(member(visit.node, name), [...visit.path, name])
    return {
      visitors: {
        Outputs: ({ node, path }) => {
          for (const [name, value] of entriesOf(node)) {
            if (typeof value !== "string") continue
            const expressions = value.startsWith("$") ? [value] : embedded(value)
            for (const expression of expressions)
              if (!expression.startsWith("$faker.")) check(expression, [...path, name])
          }
        },
        Step: ({ node, path }) => {
          for (const name of ["operationPath", "channelPath"]) {
            const value = member(node, name)
            if (typeof value === "string") for (const expression of embedded(value)) check(expression, [...path, name])
          }
        },
        CriterionObject: field("context"),
        SelectorObject: field("context"),
        ReusableObject: field("reference"),
      },
    }
  },
})
