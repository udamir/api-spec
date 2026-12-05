// The example items of a site as each semantics finds them: Spectral's `getMediaValidationItems` and
// `getSchemaValidationItems` (and its message examples), the native rules' items, Redocly's media, parameter and schema
// items; Arazzo inputs and GraphAPI defaults (no vendor rule validates them) as the native items.

import { getProp, isPlainObject, type JsonObject, type JsonPath } from "../base.ts"
import type { Scope } from "../types.ts"
import type { CheckerSetup } from "./checkers.ts"
import { isRef, resolveRef, toPointer } from "./json.ts"
import { graphApiItems, nativeSchemaItems, redoclySchemaItems } from "./schema-items.ts"
import {
  nativeHolderItems,
  nativeMessageItems,
  nativeResponse2Items,
  redoclyMediaItems,
  redoclyParameterItems,
  type Holder,
} from "./site-items.ts"
import { mediaItems, schemaItems } from "./spectral-items.ts"
import type { ExampleItem, ExampleValidatorOptions, SiteKind } from "./types.ts"

/** One site: its kind, object, written path and API side. */
export interface SiteOf {
  readonly kind: SiteKind
  readonly value: JsonObject
  readonly at: JsonPath
  readonly scope: Scope
}

type Setup = CheckerSetup & { readonly semantics: ExampleValidatorOptions["semantics"] }

const holderOf = (setup: Setup, site: SiteOf): Holder => ({
  value: site.value,
  at: site.at,
  root: setup.root,
  member: "schema",
  scope: site.scope,
})

type Source = (setup: Setup, site: SiteOf) => ExampleItem[]

const holderItems: Source = (setup, site) => nativeHolderItems(holderOf(setup, site))
const schemaSiteItems: Source = (setup, site) => nativeSchemaItems(site.value, site.at, setup.version)
const graphSiteItems: Source = (_setup, site) => graphApiItems(site.value, site.at)

/** The native rules' items by site kind (also Redocly's for the sites it has no rule for). */
const NATIVE: Readonly<Record<SiteKind, Source>> = {
  "oas:MediaType": holderItems,
  "oas:Parameter": (setup, site) => (setup.version === "oas2" ? [] : holderItems(setup, site)),
  "oas:Header": (setup, site) => (setup.version === "oas2" ? [] : holderItems(setup, site)),
  "oas:Response": (setup, site) => (setup.version === "oas2" ? nativeResponse2Items(holderOf(setup, site)) : []),
  "asyncapi:Message": (setup, site) => nativeMessageItems(holderOf(setup, site)),
  "oas:Schema": schemaSiteItems,
  "asyncapi:Schema": schemaSiteItems,
  "arazzo:Schema": schemaSiteItems,
  "gql:Argument": graphSiteItems,
  "gql:InputField": graphSiteItems,
}

const nativeItems: Source = (setup, site) => NATIVE[site.kind](setup, site)

const redoclyItems = (setup: Setup, site: SiteOf): ExampleItem[] => {
  if (site.kind === "oas:MediaType") return redoclyMediaItems(holderOf(setup, site))
  if (site.kind === "oas:Parameter") return redoclyParameterItems(holderOf(setup, site))
  if (site.kind === "oas:Schema" || site.kind === "asyncapi:Schema") return redoclySchemaItems(site.value, site.at)
  return nativeItems(setup, site)
}

/** Spectral's message examples: each example's `payload` and `headers` (`allErrors`), whatever the schema format. */
const spectralMessageItems = (site: SiteOf): ExampleItem[] => {
  const examples = site.value["examples"]
  if (!Array.isArray(examples)) return []
  return examples.flatMap((example: unknown, index) =>
    (["payload", "headers"] as const).flatMap((field): ExampleItem[] => {
      const value = getProp(example, field)
      if (value === undefined) return []
      const at = [...site.at, "examples", index, field]
      return [{ schema: toPointer([...site.at, field]), value, at, scope: "none", member: field, allErrors: true }]
    }),
  )
}

const memberOf = (path: JsonPath): ExampleItem["member"] => {
  const field = path.find((segment) => segment === "examples" || segment === "default")
  return field === "examples" || field === "default" ? field : "example"
}

/**
 * The site as Spectral's resolved tree has it: `examples` members that are references replaced by their targets
 * (Spectral validates the resolved document; the validator reads the bundle as written).
 */
const resolvedExamples = (setup: Setup, value: JsonObject): JsonObject => {
  const examples = value["examples"]
  if (!isPlainObject(examples) || !Object.values(examples).some(isRef)) return value
  const resolved: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(examples)) resolved[key] = resolveRef(setup.root, entry).value ?? entry
  return { ...value, examples: resolved }
}

/** Spectral's `oasExample` items of an OpenAPI site (media types, parameters, headers, 2.0 responses, schemas). */
const spectralOasItems = (setup: Setup, site: SiteOf): ExampleItem[] => {
  const oasVersion = setup.version === "oas2" ? 2 : 3
  const schema = site.kind === "oas:Schema" ? site.at : [...site.at, "schema"]
  const found =
    site.kind === "oas:Schema"
      ? schemaItems({ oasVersion }, site.value, site.at)
      : mediaItems({ oasVersion }, resolvedExamples(setup, site.value), site.at)
  const scope = site.kind === "oas:Schema" ? "none" : site.scope
  return found.map((item) => ({
    schema: toPointer(schema),
    value: item.value,
    at: item.path,
    scope,
    member: memberOf(item.path.slice(site.at.length)),
  }))
}

const spectralItems = (setup: Setup, site: SiteOf): ExampleItem[] => {
  if (site.kind === "asyncapi:Message") return spectralMessageItems(site)
  if (site.kind.startsWith("oas:")) return spectralOasItems(setup, site)
  return nativeItems(setup, site)
}

/** The items of a site for the validator's semantics. */
export const itemsOf = (setup: Setup, site: SiteOf): ExampleItem[] => {
  if (setup.semantics === "redocly") return redoclyItems(setup, site)
  if (setup.semantics === "spectral") return spectralItems(setup, site)
  return nativeItems(setup, site)
}

/** The members whose presence a site needs to hold an example, per site kind (any semantics). */
const MEMBERS: Readonly<Record<SiteKind, readonly string[]>> = {
  "oas:MediaType": ["example", "examples"],
  "oas:Parameter": ["example", "examples"],
  "oas:Header": ["example", "examples"],
  "oas:Response": ["examples"],
  "asyncapi:Message": ["examples"],
  "oas:Schema": ["example", "examples", "default", "x-example"],
  "asyncapi:Schema": ["example", "examples", "default"],
  "arazzo:Schema": ["examples", "default"],
  "gql:Argument": ["default"],
  "gql:InputField": ["default"],
}

/**
 * False when a site cannot hold an example for any semantics (none of the members examples come from): a host can
 * skip such sites before it builds their paths or asks for the document's validator.
 */
export const holdsExamples = (kind: SiteKind, value: unknown): boolean => {
  if (!isPlainObject(value)) return false
  for (const member of MEMBERS[kind]) if (member in value) return true
  return false
}
