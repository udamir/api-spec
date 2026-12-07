// The native API rule implementations (design chapter 16 §16.8.3): each rule is its tree-rule port (`NativeRule.tree`,
// a `defineRule` definition per request) and the metadata the catalog compiles it with. With Redocly's `x-webhooks`
// facet the port also runs on the 3.0 `x-webhooks` (`x-webhooks.ts`).

import type { FormatFamily, RuleDefinition } from "../../../../core/index.ts"
import {
  hasVendorFacet,
  type NativeProfile,
  type NativeRuleImplementation,
  type NativeRuleRequest,
} from "../../types.ts"
import { withXWebhooks } from "./x-webhooks.ts"

/** The port of a rule for a request. */
export type Port = (request: NativeRuleRequest) => RuleDefinition

/** Redocly's rule documentation (the `reference` of its problems). */
const REDOCLY_DOCS = "https://redocly.com/docs/cli/rules/oas"

const BOTH: readonly NativeProfile[] = ["redocly", "native"]

/** What an implementation adds to its port. */
export interface RuleMeta {
  /** The native defaults of the rule's options. */
  readonly defaults?: Readonly<Record<string, unknown>>
  /** The format families of the IR rule, or of the IR rule for a request. Default: OpenAPI. */
  readonly families?: readonly FormatFamily[] | ((request: NativeRuleRequest) => readonly FormatFamily[])
  /** The rule reports every unresolved reference per site (the run drops Spectral's `invalid-ref` diagnostics). */
  readonly reportsUnresolvedReferences?: boolean
  /** The port handles Redocly's `x-webhooks` facet itself (a collector, whose state the replay would replace). */
  readonly ownsFacet?: boolean
}

const familiesOf = (meta: RuleMeta, request: NativeRuleRequest): readonly FormatFamily[] => {
  const families = meta.families ?? ["openapi"]
  return typeof families === "function" ? families(request) : families
}

/**
 * A native implementation: the IR rule carrying the port for a request; name, severity and formats are placeholders
 * the catalog compilation replaces. `docs` is the rule's page under Redocly's documentation.
 */
export const implementation = (
  id: string,
  docs: string,
  port: Port,
  meta: RuleMeta = {},
): NativeRuleImplementation => ({
  profiles: BOTH,
  defaults: meta.defaults ?? {},
  pins: {},
  create: (request) => {
    const tree = port(request)
    return {
      type: "native",
      name: id,
      description: null,
      message: null,
      severity: 1,
      recommended: true,
      formats: null,
      documentationUrl: request.profile === "redocly" ? `${REDOCLY_DOCS}/${docs}` : null,
      needs: "raw",
      options: request.options,
      families: familiesOf(meta, request),
      ...(meta.reportsUnresolvedReferences === true ? { reportsUnresolvedReferences: true } : {}),
      tree: meta.ownsFacet !== true && hasVendorFacet(request, "x-webhooks") ? withXWebhooks(tree) : tree,
    }
  },
})
