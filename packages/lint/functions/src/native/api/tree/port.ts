// Ports of the native API rules to the tree-rule API (design chapter 16 §16.8.3, stage T1): a v1 implementation with a
// port gives IR rules that carry it (`NativeRule.tree`), so the tree engine runs the port and the model engine `check`.
// With Redocly's `x-webhooks` facet the port also runs on the 3.0 `x-webhooks` (`x-webhooks.ts`).

import type { RuleDefinition } from "@aspec/lint-core"
import { hasVendorFacet, type NativeRuleImplementation, type NativeRuleRequest } from "../../types.ts"
import { withXWebhooks } from "./x-webhooks.ts"

/** The port of a rule for a request. */
export type Port = (request: NativeRuleRequest) => RuleDefinition

/**
 * The implementation with its port. A port that `ownsFacet` handles Redocly's `x-webhooks` itself (a collector, whose
 * state the generic replay would replace).
 */
export const ported = (
  implementation: NativeRuleImplementation,
  port: Port,
  ownsFacet = false,
): NativeRuleImplementation => ({
  ...implementation,
  create: (request) => {
    const rule = implementation.create(request)
    const tree = port(request)
    return { ...rule, tree: !ownsFacet && hasVendorFacet(request, "x-webhooks") ? withXWebhooks(tree) : tree }
  },
})
