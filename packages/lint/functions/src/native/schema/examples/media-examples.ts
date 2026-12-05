// `valid-media-example`: media type, parameter, header, OpenAPI 2.0 response and AsyncAPI 2 message examples
// validate against their schema. Native behaviour is chapter 15's merge (Spectral's checks with its messages, formats,
// open objects; facets `media-type`, `parameter`, `header`, `message`; `message-custom-format` has no native check).
// The Redocly profile is `no-invalid-media-type-examples` (facet `media-type`) and `no-invalid-parameter-examples`
// (facet `parameter`) of Redocly CLI 2.87.0 (MIT): their items, closed objects unless `allowAdditionalProperties`,
// Redocly's wording, `from` the media type or parameter.

import type { NativeRule, NativeRuleContext } from "@aspec/lint-core"
import {
  booleanOptions,
  hasFacet,
  hasVendorFacet,
  type NativeRuleImplementation,
  type NativeRuleRequest,
} from "../implementation.ts"
import { dataOf, rootOf, siteRule, type Site, type SiteState } from "../sites.ts"
import { REDOCLY_DOCS } from "../values.ts"
import { nativeChecker, redoclyChecker, type ExampleItem, type Placed } from "./checkers.ts"
import {
  nativeHolderItems,
  nativeMessageItems,
  nativeResponse2Items,
  redoclyMediaItems,
  redoclyParameterItems,
} from "./media-items.ts"

const NAME = "valid-media-example"
const FAMILIES = ["openapi", "asyncapi"] as const

type Items = (site: Site, root: unknown) => ExampleItem[]

/** The item sources by kind for the request's facets and profile. */
const sourcesOf = (request: NativeRuleRequest): Map<string, Items> => {
  const sources = new Map<string, Items>()
  if (request.profile === "redocly") {
    if (hasFacet(request, "media-type")) sources.set("oas:MediaType", redoclyMediaItems)
    if (hasFacet(request, "parameter")) sources.set("oas:Parameter", redoclyParameterItems)
    return sources
  }
  if (hasFacet(request, "media-type")) {
    sources.set("oas:MediaType", nativeHolderItems)
    sources.set("oas:Response", (site, root) => (site.version === "oas2" ? nativeResponse2Items(site, root) : []))
  }
  if (hasFacet(request, "parameter"))
    sources.set("oas:Parameter", (site, root) => (site.version === "oas2" ? [] : nativeHolderItems(site, root)))
  if (hasFacet(request, "header"))
    sources.set("oas:Header", (site, root) => (site.version === "oas2" ? [] : nativeHolderItems(site, root)))
  if (hasFacet(request, "message")) sources.set("asyncapi:Message", nativeMessageItems)
  return sources
}

const schemas = (context: NativeRuleContext) => (): ReturnType<NativeRuleContext["nodes"]> => [
  ...context.nodes("oas:Schema"),
  ...context.nodes("asyncapi:Schema"),
]

const reportItems = (site: Site, context: NativeRuleContext, problems: readonly Placed[], vendor: boolean): void => {
  const at = rootOf(site.node)
  for (const problem of problems)
    context.report({
      message: problem.message,
      at,
      path: problem.path,
      ...(problem.onKey ? { onKey: true } : {}),
      ...(problem.suggest === undefined ? {} : { suggest: problem.suggest }),
      ...(vendor ? { from: { at, path: site.path } } : {}),
    })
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
    const sources = sourcesOf(request)
    return siteRule({
      name: NAME,
      kinds: [...sources.keys()],
      families: FAMILIES,
      documentationUrl: `${REDOCLY_DOCS}/oas/${pageOf(request)}`,
      options: { allowAdditionalProperties },
      xWebhooks: hasVendorFacet(request, "x-webhooks"),
      check: (site, context, defer) => {
        const root = dataOf(context)
        /* v8 ignore next -- the rule subscribes to the kinds of its sources only */
        const items = sources.get(site.node.kind)?.(site, root) ?? []
        if (items.length === 0) return
        const closed = !allowAdditionalProperties
        const run = (): void => {
          const checker = vendor
            ? redoclyChecker(root, site.version, schemas(context), closed)
            : nativeChecker(root, site.version, schemas(context), closed)
          reportItems(site, context, items.flatMap(checker), vendor)
        }
        // closing objects copies the document with every schema of the model: only known after the crawl
        if (closed) defer(run)
        else run()
      },
    })
  },
}
