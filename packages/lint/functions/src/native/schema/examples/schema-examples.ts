// `valid-schema-example`: a schema's own example values validate against it. Native behaviour is chapter 15's merge:
// Spectral's checks (`example`, `default`, JSON Schema `examples`, AsyncAPI payloads, formats, open objects) with
// Spectral's messages; facets `example`, `examples`, `default`, `payload-examples`, `payload-default`. The Redocly
// profile is `no-invalid-schema-examples` (Redocly CLI 2.87.0, MIT): `example` and `examples` items, no `default`,
// closed objects unless `allowAdditionalProperties`, its wording, `from` the schema. The items and their validation
// are `@aspec/jv/examples`'; the rule selects the native items by facet.

import type { JsonPath, NativeRule } from "@aspec/lint-core"
import { holdsExamples, type ExampleItem } from "@aspec/jv/examples"
import {
  booleanOptions,
  hasFacet,
  hasVendorFacet,
  type NativeRuleImplementation,
  type NativeRuleRequest,
} from "../implementation.ts"
import { siteRule, type Site, type SiteState } from "../sites.ts"
import { REDOCLY_DOCS } from "../values.ts"
import { reportResults, siteKindOf, validatorOf } from "./shared.ts"

const NAME = "valid-schema-example"
const SCHEMAS = ["oas:Schema", "asyncapi:Schema"] as const
const FAMILIES = ["openapi", "asyncapi"] as const

interface Facets {
  readonly example: boolean
  readonly examples: boolean
  readonly default: boolean
  readonly payloadExamples: boolean
  readonly payloadDefault: boolean
}

const facetsOf = (request: NativeRuleRequest): Facets => ({
  example: hasFacet(request, "example"),
  examples: hasFacet(request, "examples"),
  default: hasFacet(request, "default"),
  payloadExamples: hasFacet(request, "payload-examples"),
  payloadDefault: hasFacet(request, "payload-default"),
})

/** A message payload's root schema (AsyncAPI 2.x `payload`, 3.x `payload` or its multi-format `schema`). */
const isPayload = (path: JsonPath): boolean =>
  path.at(-1) === "payload" || (path.at(-1) === "schema" && path.at(-2) === "payload")

/** Whether the native rule validates an item of the site, by facet and position. */
const selected = (site: Site, facets: Facets): ((item: ExampleItem) => boolean) => {
  const payload = (site.version === "async2" || site.version === "async3") && isPayload(site.path)
  const members = {
    example: facets.example,
    examples: payload ? facets.payloadExamples : facets.examples,
    default: payload ? facets.payloadDefault : facets.default,
  }
  return (item) => (item.member === "default" || item.member === "examples" ? members[item.member] : members.example)
}

export const validSchemaExample: NativeRuleImplementation = {
  profiles: ["native", "redocly"],
  families: FAMILIES,
  defaults: { allowAdditionalProperties: true },
  pins: { redocly: { allowAdditionalProperties: false } },
  create: (request): NativeRule<SiteState> => {
    const vendor = request.profile === "redocly"
    const { allowAdditionalProperties } = booleanOptions(NAME, request.options, {
      allowAdditionalProperties: !vendor,
    })
    const facets = facetsOf(request)
    const closed = !allowAdditionalProperties
    return siteRule({
      name: NAME,
      kinds: SCHEMAS,
      families: FAMILIES,
      documentationUrl: `${REDOCLY_DOCS}/oas/no-invalid-schema-examples`,
      options: { allowAdditionalProperties },
      xWebhooks: hasVendorFacet(request, "x-webhooks"),
      check: (site, context, defer) => {
        const kind = siteKindOf(site)
        if (!holdsExamples(kind, site.value)) return
        const validator = validatorOf(site, context, vendor, closed)
        const found = validator.itemsAt(kind, site.value, site.path, "none")
        const items = vendor ? found : found.filter(selected(site, facets))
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
