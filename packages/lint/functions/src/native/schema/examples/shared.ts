// What the example rules share on both engines: the kinds they visit as the example engine (`@aspec/jv/examples`)
// names its sites, the site a rule selects its items at, and the rule's specification. The v1 rule (`rule.ts`, the
// model engine's oracle of the engine differential until T7) and the tree-rule port (`tree.ts`, the validation visitor
// of design chapter 16 §16.2.5) both run a spec.

import type { FormatFamily, JsonObject, JsonPath, Scope as ApiScope } from "@aspec/lint-core"
import type { ExampleItem, ExampleValidator, SiteKind } from "@aspec/jv/examples"
import type { Above, SpecVersion } from "../sites.ts"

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

/** A site that holds examples, as a rule selects its items there (on either engine). */
export interface ExampleSite {
  readonly kind: SiteKind
  readonly value: JsonObject
  /** The document path of the site: the items' values are below it. */
  readonly path: JsonPath
  readonly version: SpecVersion
  /** The API side of the visit (null: neither). */
  readonly scope: ApiScope
  /** The nearest kind node above the site, through `$ref` sites. */
  parent(): Above | undefined
}

/** An example rule: where it looks, whose semantics it validates with and which items of a site it validates. */
export interface ExampleRuleSpec {
  readonly name: string
  /** The kinds checked (site kinds). */
  readonly kinds: readonly string[]
  readonly families: readonly FormatFamily[]
  readonly documentationUrl: string
  readonly options: Readonly<Record<string, unknown>>
  /** Also check the sites under OpenAPI 3.0 `x-webhooks` (Redocly's vendor facet). */
  readonly xWebhooks: boolean
  /** Redocly's profile: its semantics, and reports `from` the site. */
  readonly vendor: boolean
  /** Objects without `additionalProperties` are closed. */
  readonly closed: boolean
  /** The items of a site the rule validates. */
  readonly items: (validator: ExampleValidator, site: ExampleSite) => readonly ExampleItem[]
}
