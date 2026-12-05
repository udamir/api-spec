// What the example rules share: the document's example validator from `@aspec/jv/examples` (native or Redocly
// semantics, open or closed objects, the model's schema nodes as the schema positions) and the reports of its results
// at their written places (Redocly: `from` the site).
//
// Seam for the tree rules (stage T1, chapter 16 §16.2.5): `validatorOf` becomes the rule context's
// `ctx.examples({ semantics, closed })` (the document's shared validator, dropped with the run) and the two rules
// become validation visitors (`validateSite(kind, node.value, node.writtenPath, scope)` → `ctx.report`); the
// schema-position callback is then fed by the walk's schema nodes instead of the model's.

import type { NativeRuleContext } from "@aspec/lint-core"
import { exampleValidator, type ExampleResult, type ExampleValidator, type SiteKind } from "@aspec/jv/examples"
import { dataOf, rootOf, type Site } from "../sites.ts"

/** The kinds the example rules subscribe to, as the example engine names its sites. */
export const SITE_KINDS: ReadonlyMap<string, SiteKind> = new Map(
  (
    [
      "oas:MediaType",
      "oas:Parameter",
      "oas:Header",
      "oas:Response",
      "asyncapi:Message",
      "oas:Schema",
      "asyncapi:Schema",
    ] as const
  ).map((kind) => [kind, kind]),
)

/** The site kind of a node (the rules subscribe to site kinds only). */
export const siteKindOf = (site: Site): SiteKind => {
  const kind = SITE_KINDS.get(site.node.kind)
  /* v8 ignore next -- the rules subscribe to the site kinds only */
  if (kind === undefined) throw new TypeError(`not a site kind: ${site.node.kind}`)
  return kind
}

/** The schema nodes of the model: the positions the closed views close. */
const schemas = (context: NativeRuleContext) => (): ReturnType<NativeRuleContext["nodes"]> => [
  ...context.nodes("oas:Schema"),
  ...context.nodes("asyncapi:Schema"),
]

/** The document's example validator for the rule's profile and objects (one per document, shared by the rules). */
export const validatorOf = (
  site: Site,
  context: NativeRuleContext,
  vendor: boolean,
  closed: boolean,
): ExampleValidator =>
  exampleValidator(dataOf(context), {
    semantics: vendor ? "redocly" : "native",
    version: site.version,
    closed,
    schemas: schemas(context),
  })

/** Reports results at their places (Redocly: `from` the site). */
export const reportResults = (
  site: Site,
  context: NativeRuleContext,
  results: readonly ExampleResult[],
  vendor: boolean,
): void => {
  const at = rootOf(site.node)
  for (const result of results)
    context.report({
      message: result.message,
      at,
      path: result.path,
      ...(result.onKey ? { onKey: true } : {}),
      ...(result.suggest === undefined ? {} : { suggest: result.suggest }),
      ...(vendor ? { from: { at, path: site.path } } : {}),
    })
}
