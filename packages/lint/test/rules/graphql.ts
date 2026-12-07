// Test helpers of the GraphQL rules (stage TG): a rule run on SDL text without the engine — the adapter parses the text
// (`parseGraphql`, which builds the source facts), the rule's tree rule visits the document root with a context that
// gives the facts and collects reports, printed as `line:column-line:column path message` (1-based positions).

import type { GraphqlFacts, JsonPath, Range, RuleContext } from "../../src/core/index.ts"
import { parseGraphql } from "../../src/parse/index.ts"
import { graphqlRules } from "../../src/rules/native/graphql/index.ts"

export interface Reported {
  readonly message: string
  readonly at: JsonPath
  readonly range: Range
}

/** The source facts of SDL text. */
export const factsOf = async (sdl: string): Promise<GraphqlFacts> => {
  const document = await parseGraphql(sdl, "schema.graphql")
  const facts = document.adapterFacts?.graphapi
  if (facts === undefined) throw new Error(`no facts: ${JSON.stringify(document.diagnostics)}`)
  return facts
}

const position = (range: Range): string =>
  `${String(range.start.line + 1)}:${String(range.start.character + 1)}-${String(range.end.line + 1)}:${String(range.end.character + 1)}`

/** A rule's reports on SDL text under a profile (`graphql-eslint` by default). */
export const reportsOf = async (
  id: string,
  sdl: string,
  options: Readonly<Record<string, unknown>> = {},
  profile: "graphql-eslint" | "native" = "graphql-eslint",
): Promise<Reported[]> => {
  const implementation = graphqlRules[id]
  if (implementation === undefined) throw new Error(`no rule ${id}`)
  const rule = implementation.create({ profile, options, facets: [null] })
  const facts = await factsOf(sdl)
  const out: Reported[] = []
  const ctx = {
    adapterFacts: () => facts,
    report: (report: { message: string; at?: JsonPath; range?: Range }) =>
      out.push({ message: report.message, at: report.at ?? [], range: report.range as Range }),
  } as unknown as RuleContext
  rule.tree?.visit?.(undefined as never, ctx)
  return out
}

/** A rule's reports as `line:column-line:column path message`, sorted. */
export const lintGraphql = async (
  id: string,
  sdl: string,
  options: Readonly<Record<string, unknown>> = {},
  profile: "graphql-eslint" | "native" = "graphql-eslint",
): Promise<string[]> =>
  (await reportsOf(id, sdl, options, profile))
    .map((item) => `${position(item.range)} ${item.at.join(".")} ${item.message}`)
    .sort()
