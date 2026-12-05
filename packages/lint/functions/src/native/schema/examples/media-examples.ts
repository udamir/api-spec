// `valid-media-example`: media type, parameter, header, OpenAPI 2.0 response and AsyncAPI 2 message examples
// validate against their schema. Native behaviour is chapter 15's merge (Spectral's checks with its messages, formats,
// open objects; facets `media-type`, `parameter`, `header`, `message`; `message-custom-format` has no native check).
// The Redocly profile is `no-invalid-media-type-examples` (facet `media-type`) and `no-invalid-parameter-examples`
// (facet `parameter`) of Redocly CLI 2.87.0 (MIT): their items, closed objects unless `allowAdditionalProperties`,
// Redocly's wording, `from` the media type or parameter. The items and their validation are `@aspec/jv/examples`'.

import type { NativeRule } from "@aspec/lint-core"
import type { ExampleValidator, Scope } from "@aspec/jv/examples"
import {
  booleanOptions,
  hasFacet,
  hasVendorFacet,
  type NativeRuleImplementation,
  type NativeRuleRequest,
} from "../implementation.ts"
import type { SiteState } from "../sites.ts"
import { REDOCLY_DOCS } from "../values.ts"
import { exampleRule } from "./rule.ts"
import type { ExampleSite } from "./shared.ts"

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
const redoclyScope = (site: ExampleSite): Scope => {
  for (let current = site.parent(); current !== undefined; current = current.parent()) {
    const scope = REDOCLY_SCOPES.get(current.kind)
    if (scope !== undefined) return scope
  }
  return "none"
}

/** The site's items: in the site's scope natively, in Redocly's `apiContext` on the Redocly profile. */
const itemsOf =
  (vendor: boolean) =>
  (validator: ExampleValidator, site: ExampleSite): ReturnType<ExampleValidator["itemsAt"]> =>
    validator.itemsAt(site.kind, site.value, site.path, vendor ? redoclyScope(site) : (site.scope ?? "none"))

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
    return exampleRule({
      name: NAME,
      kinds: kindsOf(request),
      families: FAMILIES,
      documentationUrl: `${REDOCLY_DOCS}/oas/${pageOf(request)}`,
      options: { allowAdditionalProperties },
      xWebhooks: hasVendorFacet(request, "x-webhooks"),
      vendor,
      closed: !allowAdditionalProperties,
      items: itemsOf(vendor),
    })
  },
}
