// Keyword combinations of one schema: Redocly's `no-schema-type-mismatch`, `nullable-type-sibling` and
// `no-mixed-number-range-constraints` (Redocly CLI 2.87.0, MIT). Native behaviour is Redocly's; the Redocly profile
// adds the `x-webhooks` vendor facet where Redocly has it.

import type { FormatFamily, NativeRule } from "@fast-lint/core"
import {
  hasVendorFacet,
  noOptions,
  PLAIN,
  type NativeRuleImplementation,
  type NativeRuleRequest,
} from "./implementation.ts"
import { siteRule, type Site, type SiteState } from "./sites.ts"
import { REDOCLY_DOCS, truthy } from "./values.ts"

const SCHEMAS = ["oas:Schema", "asyncapi:Schema"] as const
const FAMILIES = ["openapi", "asyncapi"] as const

const checkTypeMismatch = (site: Site): void => {
  const type = site.value["type"]
  if (typeof type !== "string") return
  if (type !== "array" && truthy(site.value["items"]))
    site.report(["items"], `Schema type mismatch: '${type}' type should not contain 'items' field.`)
  if (type !== "object" && truthy(site.value["properties"]))
    site.report(["properties"], `Schema type mismatch: '${type}' type should not contain 'properties' field.`)
}

const checkNullable = (site: Site): void => {
  if ("nullable" in site.value && !("type" in site.value))
    site.report(["nullable"], "The `type` field must be defined when the `nullable` field is used.")
}

const RANGES = [
  ["maximum", "exclusiveMaximum"],
  ["minimum", "exclusiveMinimum"],
] as const

const checkRanges = (site: Site): void => {
  for (const [bound, exclusive] of RANGES)
    if (typeof site.value[bound] === "number" && typeof site.value[exclusive] === "number")
      site.report([exclusive], `Schema should not have both \`${bound}\` and \`${exclusive}\`. Use one or the other.`, {
        onKey: true,
      })
}

interface KeywordRule {
  readonly name: string
  readonly docs: string
  readonly check: (site: Site) => void
  readonly xWebhooks: boolean
  readonly families: readonly FormatFamily[]
}

const schemaRule = ({ name, docs, check, xWebhooks, families }: KeywordRule): NativeRuleImplementation => ({
  ...PLAIN,
  families,
  create: (request: NativeRuleRequest): NativeRule<SiteState> => {
    noOptions(name, request.options)
    return siteRule({
      name,
      kinds: SCHEMAS,
      families,
      documentationUrl: `${REDOCLY_DOCS}/${docs}`,
      xWebhooks: xWebhooks && hasVendorFacet(request, "x-webhooks"),
      check,
    })
  },
})

export const noSchemaTypeMismatch = schemaRule({
  name: "no-schema-type-mismatch",
  docs: "common/no-schema-type-mismatch",
  check: checkTypeMismatch,
  xWebhooks: true,
  families: FAMILIES,
})

/** OpenAPI 3.0 (the catalog's versions). */
export const nullableTypeSibling = schemaRule({
  name: "nullable-type-sibling",
  docs: "oas/nullable-type-sibling",
  check: checkNullable,
  xWebhooks: true,
  families: ["openapi"],
})

/** OpenAPI 3.1+ and AsyncAPI (the catalog's versions): no `x-webhooks` facet. */
export const noMixedNumberRangeConstraints = schemaRule({
  name: "no-mixed-number-range-constraints",
  docs: "common/no-mixed-number-range-constraints",
  check: checkRanges,
  xWebhooks: false,
  families: FAMILIES,
})
