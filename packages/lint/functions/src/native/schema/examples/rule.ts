// An example rule on both engines: the v1 rule of `siteRule` (the model engine's, the oracle of the engine differential
// until T7 removes the v1 API) carrying its tree-rule port (`tree.ts`). The v1 rule takes the document's example
// validator with the model's schema nodes as the schema positions and, with closed objects, validates after the crawl
// (only then are the model's schema nodes known).

import type { NativeRule, NativeRuleContext } from "@aspec/lint-core"
import { exampleValidator, holdsExamples, type ExampleResult, type ExampleValidator } from "@aspec/jv/examples"
import { dataOf, rootOf, siteRule, type Site, type SiteState } from "../sites.ts"
import { SITE_KINDS, type ExampleRuleSpec } from "./shared.ts"
import { exampleTree } from "./tree.ts"

/** The schema nodes of the model: the positions the closed views close. */
const schemas = (context: NativeRuleContext) => (): ReturnType<NativeRuleContext["nodes"]> => [
  ...context.nodes("oas:Schema"),
  ...context.nodes("asyncapi:Schema"),
]

/** The document's example validator for the rule's profile and objects (one per document, shared by the rules). */
const validatorOf = (site: Site, context: NativeRuleContext, spec: ExampleRuleSpec): ExampleValidator =>
  exampleValidator(dataOf(context), {
    semantics: spec.vendor ? "redocly" : "native",
    version: site.version,
    closed: spec.closed,
    schemas: schemas(context),
  })

/** Reports results at their places (Redocly: `from` the site). */
const reportResults = (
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

/** The v1 check of an example rule. */
const checkModel =
  (spec: ExampleRuleSpec) =>
  (site: Site, context: NativeRuleContext, defer: (work: () => void) => void): void => {
    const kind = SITE_KINDS.get(site.node.kind)
    /* v8 ignore next -- the rules subscribe to the site kinds only */
    if (kind === undefined) throw new TypeError(`not a site kind: ${site.node.kind}`)
    if (!holdsExamples(kind, site.value)) return
    const validator = validatorOf(site, context, spec)
    const { value, path, version, node } = site
    const items = spec.items(validator, { kind, value, path, version, scope: node.scope, parent: () => node.parent() })
    if (items.length === 0) return
    const run = (): void =>
      reportResults(
        site,
        context,
        items.flatMap((item) => validator.validate(item)),
        spec.vendor,
      )
    if (spec.closed) defer(run)
    else run()
  }

/** An example rule: the v1 rule carrying its tree-rule port. */
export const exampleRule = (spec: ExampleRuleSpec): NativeRule<SiteState> => ({
  ...siteRule({ ...spec, check: checkModel(spec) }),
  tree: exampleTree(spec),
})
