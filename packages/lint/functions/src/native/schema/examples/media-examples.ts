// `valid-media-example`: media type, parameter, header, OpenAPI 2.0 response and AsyncAPI 2 message examples
// validate against their schema. Native behaviour is chapter 15's merge (Spectral's checks with its messages, formats,
// open objects; facets `media-type`, `parameter`, `header`, `message`; `message-custom-format` has no native check).
// The Redocly profile is `no-invalid-media-type-examples` (facet `media-type`) and `no-invalid-parameter-examples`
// (facet `parameter`) of Redocly CLI 2.87.0 (MIT): their items, closed objects unless `allowAdditionalProperties`,
// Redocly's wording, `from` the media type or parameter. The items and their validation are `@aspec/jv/examples`'.

import type { ModelNode, NativeRule } from "@aspec/lint-core"
import { holdsExamples, type Scope } from "@aspec/jv/examples"
import {
  booleanOptions,
  hasFacet,
  hasVendorFacet,
  type NativeRuleImplementation,
  type NativeRuleRequest,
} from "../implementation.ts"
import { siteRule, type SiteState } from "../sites.ts"
import { REDOCLY_DOCS } from "../values.ts"
import { reportResults, siteKindOf, validatorOf } from "./shared.ts"

const NAME = "valid-media-example"
const FAMILIES = ["openapi", "asyncapi"] as const

/** The kinds the rule checks for the request's facets and profile. */
const kindsOf = (request: NativeRuleRequest): string[] => {
  const kinds: string[] = []
  const vendor = request.profile === "redocly"
  if (hasFacet(request, "media-type")) kinds.push(...(vendor ? ["oas:MediaType"] : ["oas:MediaType", "oas:Response"]))
  if (hasFacet(request, "parameter")) kinds.push("oas:Parameter")
  if (!vendor && hasFacet(request, "header")) kinds.push("oas:Header")
  if (!vendor && hasFacet(request, "message")) kinds.push("asyncapi:Message")
  return kinds
}

const REDOCLY_SCOPES: ReadonlyMap<string, Scope> = new Map([
  ["oas:Parameter", "request"],
  ["oas:RequestBody", "request"],
  ["oas:Response", "response"],
])

/** Redocly's `apiContext` of a media type: of its nearest Parameter, RequestBody or Response; none elsewhere. */
const redoclyScope = (node: ModelNode): Scope => {
  for (let current = node.parent(); current !== undefined; current = current.parent()) {
    const scope = REDOCLY_SCOPES.get(current.kind)
    if (scope !== undefined) return scope
  }
  return "none"
}

/** Redocly's page of the alias the rule runs as (`no-invalid-parameter-examples` has its own). */
const pageOf = (request: NativeRuleRequest): string =>
  request.alias === "no-invalid-parameter-examples" ? request.alias : "no-invalid-media-type-examples"

export const validMediaExample: NativeRuleImplementation = {
  profiles: ["native", "redocly"],
  families: FAMILIES,
  defaults: { allowAdditionalProperties: true },
  pins: { redocly: { allowAdditionalProperties: false } },
  create: (request): NativeRule<SiteState> => {
    const vendor = request.profile === "redocly"
    const { allowAdditionalProperties } = booleanOptions(NAME, request.options, {
      allowAdditionalProperties: !vendor,
    })
    const closed = !allowAdditionalProperties
    return siteRule({
      name: NAME,
      kinds: kindsOf(request),
      families: FAMILIES,
      documentationUrl: `${REDOCLY_DOCS}/oas/${pageOf(request)}`,
      options: { allowAdditionalProperties },
      xWebhooks: hasVendorFacet(request, "x-webhooks"),
      check: (site, context, defer) => {
        const kind = siteKindOf(site)
        if (!holdsExamples(kind, site.value)) return
        const validator = validatorOf(site, context, vendor, closed)
        const scope = vendor ? redoclyScope(site.node) : (site.node.scope ?? "none")
        const items = validator.itemsAt(kind, site.value, site.path, scope)
        if (items.length === 0) return
        const run = (): void =>
          reportResults(
            site,
            context,
            items.flatMap((item) => validator.validate(item)),
            vendor,
          )
        // closing objects copies the document with every schema of the model: only known after the crawl
        if (closed) defer(run)
        else run()
      },
    })
  },
}
