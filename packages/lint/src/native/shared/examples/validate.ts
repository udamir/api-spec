// Example values validated against their schemas through the example engine of `@api-spec/jv` (the run's shared
// validator, `ctx.examples`, with aspec lint's native semantics), and their problems reported as results.

import type { ExamplesOptions, NodeView, RuleContext } from "../../../core/index.ts"
import { holdsExamples, type ExampleParameters, type ExampleResult, type SiteKind } from "@api-spec/jv/examples"

/** The kinds of the kind trees whose nodes hold example values. */
export const SITE_KINDS: readonly SiteKind[] = [
  "oas:MediaType",
  "oas:Parameter",
  "oas:Header",
  "oas:Schema",
  "oas:Response",
  "asyncapi:Message",
  "asyncapi:Schema",
  "arazzo:Schema",
  "gql:Argument",
  "gql:InputField",
]

const isSiteKind = (kind: string): kind is SiteKind => SITE_KINDS.some((site) => site === kind)

/** The native semantics with no parameters: one object, so the run hands out its validator without a lookup. */
const NATIVE: ExamplesOptions = { semantics: "native" }

/** The native semantics with the given parameters over them. */
const optionsOf = (parameters: ExampleParameters | undefined): ExamplesOptions =>
  parameters === undefined ? NATIVE : { ...parameters, semantics: "native" }

/**
 * The problems of every example value at the node (a media type, parameter, header, schema, response, message,
 * argument or input field), each at its written path; none at a node of another kind, and none at a node without a
 * member examples come from (its path is not built and the validator not asked).
 */
export const exampleProblems = (
  node: NodeView,
  ctx: RuleContext,
  parameters?: ExampleParameters,
): readonly ExampleResult[] =>
  isSiteKind(node.kind) && holdsExamples(node.kind, node.value)
    ? ctx.examples(optionsOf(parameters)).validateSite(node.kind, node.value, node.writtenPath, node.scope)
    : []

/** Reports each problem at its place, with `message` turning the engine's text into the rule's message. */
export const reportExampleProblems = (
  ctx: RuleContext,
  problems: readonly ExampleResult[],
  message: (problem: ExampleResult) => string,
): void => {
  for (const problem of problems)
    ctx.report({
      message: message(problem),
      at: problem.path,
      ...(problem.onKey ? { onKey: true } : {}),
      ...(problem.suggest === undefined ? {} : { suggest: problem.suggest }),
    })
}
