// A request that names only the vendor facet `x-webhooks` (Redocly's OpenAPI 3.0 `x-webhooks` cells, D-60, D-64): the
// rule is the one that also checks the rest of the document, but its results are only those below `x-webhooks`. A
// native rule and that cell set by two layers (or a native preset next to a `redocly.yaml`) then report each problem
// once: the native rule for the document, the cell for `x-webhooks`. The checks still see the whole document, so a
// result in `x-webhooks` that depends on the rest (a duplicate `operationId`) stays as before.

import type { NativeRule } from "@api-spec/lint-core"
import type { NativeRuleRequest } from "./types.ts"
import { portBelow } from "./vendor-facet-tree.ts"

const FACET = "x-webhooks"

/** Every facet the request names is the vendor facet (`x-webhooks`, `x-webhooks:<facet>`). */
export const onlyVendorFacet = (request: NativeRuleRequest): boolean =>
  request.facets.length > 0 &&
  request.facets.every((item) => item !== null && (item === FACET || item.startsWith(`${FACET}:`)))

/** The rule with only its `x-webhooks` results when the request names only that facet; else the rule. */
export const restrictToVendorFacet = (request: NativeRuleRequest, rule: NativeRule): NativeRule => {
  if (!onlyVendorFacet(request)) return rule
  // every rule with the vendor facet is a tree-rule port (stage T7)
  return rule.tree === undefined ? rule : { ...rule, tree: portBelow(rule.tree) }
}
