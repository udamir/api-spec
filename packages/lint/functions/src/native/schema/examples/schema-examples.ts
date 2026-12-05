// `valid-schema-example`: a schema's own example values validate against it. Native behaviour is chapter 15's merge:
// Spectral's checks (`example`, `default`, JSON Schema `examples`, AsyncAPI payloads, formats, open objects) with
// Spectral's messages; facets `example`, `examples`, `default`, `payload-examples`, `payload-default`. The Redocly
// profile is `no-invalid-schema-examples` (Redocly CLI 2.87.0, MIT): `example` and `examples` items, no `default`,
// closed objects unless `allowAdditionalProperties`, its wording, `from` the schema.

import { toPointer, type JsonPath, type NativeRule, type NativeRuleContext } from "@aspec/lint-core"
import {
  booleanOptions,
  hasFacet,
  hasVendorFacet,
  type NativeRuleImplementation,
  type NativeRuleRequest,
} from "../implementation.ts"
import { dataOf, rootOf, siteRule, type Site, type SiteState, type SpecVersion } from "../sites.ts"
import { REDOCLY_DOCS } from "../values.ts"
import { nativeChecker, redoclyChecker, type ExampleItem, type Placed } from "./checkers.ts"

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

const hasExamplesKeyword = (version: SpecVersion): boolean => version !== "oas2" && version !== "oas3_0"

/** Which members of the schema the native rule validates, by facet and position. */
const membersOf = (site: Site, facets: Facets) => {
  const asyncApi = site.version === "async2" || site.version === "async3"
  const payload = asyncApi && isPayload(site.path)
  return {
    example: facets.example && !asyncApi,
    examples: (payload ? facets.payloadExamples : facets.examples) && hasExamplesKeyword(site.version),
    default: payload ? facets.payloadDefault : facets.default,
  }
}

/** The values the native rule validates: `example` (OpenAPI), `examples` items (2020-12, AsyncAPI), `default`. */
const nativeItems = (site: Site, facets: Facets): ExampleItem[] => {
  const value = site.value
  if (!("example" in value) && !("examples" in value) && !("default" in value)) return []
  let schema: string | undefined
  const items: ExampleItem[] = []
  const add = (item: unknown, below: JsonPath): void => {
    schema ??= toPointer(site.path)
    items.push({ schema, value: item, path: [...site.path, ...below], scope: "none", allErrors: false })
  }
  const members = membersOf(site, facets)
  if (members.example && "example" in value) add(value["example"], ["example"])
  const examples = value["examples"]
  if (members.examples && Array.isArray(examples))
    examples.forEach((example: unknown, index) => add(example, ["examples", index]))
  if (members.default && "default" in value) add(value["default"], ["default"])
  return items
}

/**
 * Redocly's items: `examples` items (at the index of their first equal, Redocly's `indexOf`), then `example`; a schema
 * its Ajv cannot compile is reported at the schema's `schema` child (`parentLocation.child('schema')`).
 */
const redoclyItems = (site: Site): ExampleItem[] => {
  const value = site.value
  const items: ExampleItem[] = []
  const examples = value["examples"]
  const example = value["example"]
  if (!Array.isArray(examples) && example === undefined) return items
  const schema = toPointer(site.path)
  const erroredAt = [...site.path, "schema"]
  if (Array.isArray(examples))
    for (const entry of examples as unknown[])
      items.push({
        schema,
        value: entry,
        path: [...site.path, "examples", examples.indexOf(entry)],
        scope: "none",
        allErrors: false,
        erroredAt,
      })
  const nullable = value["nullable"] === true && example === null && value["type"] !== undefined
  if (example !== undefined && !nullable)
    items.push({ schema, value: example, path: [...site.path, "example"], scope: "none", allErrors: false, erroredAt })
  return items
}

/** Reports the problems of the items at their places (Redocly: `from` the schema). */
const report = (site: Site, context: NativeRuleContext, problems: readonly Placed[], from: boolean): void => {
  const at = rootOf(site.node)
  for (const problem of problems)
    context.report({
      message: problem.message,
      at,
      path: problem.path,
      ...(problem.onKey ? { onKey: true } : {}),
      ...(problem.suggest === undefined ? {} : { suggest: problem.suggest }),
      ...(from ? { from: { at, path: site.path } } : {}),
    })
}

const schemas = (context: NativeRuleContext) => (): ReturnType<NativeRuleContext["nodes"]> => [
  ...context.nodes("oas:Schema"),
  ...context.nodes("asyncapi:Schema"),
]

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
    return siteRule({
      name: NAME,
      kinds: SCHEMAS,
      families: FAMILIES,
      documentationUrl: `${REDOCLY_DOCS}/oas/no-invalid-schema-examples`,
      options: { allowAdditionalProperties },
      xWebhooks: hasVendorFacet(request, "x-webhooks"),
      check: (site, context, defer) => {
        const root = dataOf(context)
        const closed = !allowAdditionalProperties
        const items = vendor ? redoclyItems(site) : nativeItems(site, facets)
        if (items.length === 0) return
        const run = (): void => {
          const checker = vendor
            ? redoclyChecker(root, site.version, schemas(context), closed)
            : nativeChecker(root, site.version, schemas(context), closed)
          report(site, context, items.flatMap(checker), vendor)
        }
        // closing objects copies the document with every schema of the model: only known after the crawl
        if (closed) defer(run)
        else run()
      },
    })
  },
}
