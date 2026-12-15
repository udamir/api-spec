// The example items of a site, found by its kind's item rules (`ItemRules`): the values of media types, parameters,
// headers and responses (`example`, the `examples` map), of AsyncAPI messages (each example's `payload` and
// `headers`) and of schemas (`example`, the `examples` array, `default`, `x-example`). One finder per kind, chosen
// once per validator.

import { getProp, isObjectLike, isPlainObject, type JsonObject, type JsonPath } from "../base.ts"
import type { Scope } from "../types.ts"
import { isRef, read, resolveRef, toPointer } from "./json.ts"
import type { ExampleItem, ExampleMember, ItemMember, ResolvedItemRules, SiteKind } from "./types.ts"

/** One site: its kind, object, written path and API side. */
export interface SiteOf {
  readonly kind: SiteKind
  readonly value: JsonObject
  readonly at: JsonPath
  readonly scope: Scope
}

/** What every finder reads besides the site: the document, and whether compile issues are placed at the schema. */
export interface FinderSetup {
  readonly root: unknown
  readonly issueAtSchema: boolean
}

/** The items of one site. */
export type Finder = (site: SiteOf) => ExampleItem[]

/** The API side of a site's items. */
const sideOf = (rules: ResolvedItemRules, scope: Scope): Scope => {
  if (rules.side === "site") return scope
  return rules.side === "none" ? null : rules.side
}

/** Where a holder's items go: the schema member, the side. */
interface Holder {
  readonly rules: ResolvedItemRules
  readonly setup: FinderSetup
  readonly site: SiteOf
  readonly schema: string
  readonly scope: Scope
}

const holderItem = (holder: Holder, value: unknown, at: JsonPath, member: ExampleMember): ExampleItem => ({
  schema: holder.schema,
  value,
  at,
  scope: holder.scope,
  member,
  allErrors: false,
})

/** An item whose value was reached through a reference: other sites can reach it too (the validator memoizes it). */
const sharedItem = (found: ExampleItem, written: unknown): ExampleItem =>
  isRef(written) ? { ...found, shared: true } : found

/** The holder's `example`: at the site, or (`exampleRefAtTarget`) a `$ref` followed to its target's path. */
const exampleOf = (holder: Holder): ExampleItem[] => {
  const { site, rules } = holder
  const written = site.value["example"]
  const at = [...site.at, "example"]
  if (!rules.exampleRefAtTarget) return [holderItem(holder, written, at, "example")]
  const target = resolveRef(holder.setup.root, written, at)
  return target.path === undefined
    ? []
    : [sharedItem(holderItem(holder, target.value, target.path, "example"), written)]
}

/** The `examples` container as the rules read it: a plain object, or (`arrayAsMap`) any object. */
const examplesMap = (holder: Holder): object | undefined => {
  const examples: unknown = holder.site.value["examples"]
  if (isPlainObject(examples)) return examples
  return holder.rules.arrayAsMap && isObjectLike(examples) ? examples : undefined
}

/** An `examples` entry, where its value is and whether other sites reach it. */
interface Entry {
  readonly value: unknown
  readonly at: JsonPath
  readonly shared: boolean
}

/**
 * An `examples` entry as the rules read a `$ref` one: followed to its target (`atTarget`), resolved in place (`inPlace`,
 * only in a plain map, as Spectral's resolved copy has it), or as written (`skip`: a reference holds no value); an
 * entry whose reference does not resolve at its target is `undefined`.
 */
const entryOf = (holder: Holder, entry: unknown, at: JsonPath, plain: boolean): Entry | undefined => {
  const refs = holder.rules.exampleRefs
  if (!isRef(entry) || refs === "skip") return { value: entry, at, shared: false }
  const root = holder.setup.root
  if (refs === "inPlace") return { value: plain ? (resolveRef(root, entry).value ?? entry) : entry, at, shared: false }
  const target = resolveRef(root, entry, at)
  return target.path === undefined ? undefined : { value: target.value, at: target.path, shared: true }
}

/** The item of an Example Object: its first defined value field, or (`reportMissingValue`) an item without a value. */
const exampleObjectItem = (holder: Holder, example: object, at: JsonPath): ExampleItem | undefined => {
  const { rules } = holder
  if (rules.skipExternal && read(example, "externalValue") !== undefined) return undefined
  for (const field of rules.valueFields) {
    const value = read(example, field)
    if (value !== undefined) return holderItem(holder, value, [...at, field], "examples")
  }
  if (!rules.reportMissingValue) return undefined
  return holderItem(holder, undefined, [...at, rules.valueFields.at(-1) ?? "value"], "examples")
}

/** The items of the `examples` map: Example Objects, or the values themselves (`examplesMap: "values"`). */
const examplesOf = (holder: Holder): ExampleItem[] => {
  const examples = examplesMap(holder)
  if (examples === undefined) return []
  const base = [...holder.site.at, "examples"]
  if (holder.rules.examplesMap === "values")
    return Object.keys(examples).map((key) => holderItem(holder, read(examples, key), [...base, key], "examples"))
  const plain = isPlainObject(examples)
  const items: ExampleItem[] = []
  for (const key of Object.keys(examples)) {
    const written = read(examples, key)
    const entry = entryOf(holder, written, [...base, key], plain)
    if (entry === undefined || !isObjectLike(entry.value)) continue
    const found = exampleObjectItem(holder, entry.value, entry.at)
    if (found !== undefined) items.push(entry.shared ? { ...found, shared: true } : found)
  }
  return items
}

/** A holder site has items: it has a `schema` (unless `withoutSchema`) and a side (with `requireSide`). */
const holds = (rules: ResolvedItemRules, site: SiteOf): boolean =>
  (rules.withoutSchema || site.value["schema"] !== undefined) && !(rules.requireSide && site.scope === null)

/** The items of a media type, parameter, header or response. */
const holderItems = (rules: ResolvedItemRules, setup: FinderSetup, site: SiteOf): ExampleItem[] => {
  if (!holds(rules, site)) return []
  const holder: Holder = {
    rules,
    setup,
    site,
    schema: toPointer([...site.at, "schema"]),
    scope: sideOf(rules, site.scope),
  }
  const hasExample = "example" in site.value
  const items: ExampleItem[] = []
  for (const member of rules.members) {
    if (member === "example" && hasExample) items.push(...exampleOf(holder))
    if (member === "examples" && !(hasExample && rules.exampleHidesExamples)) items.push(...examplesOf(holder))
  }
  return items
}

const JSON_SCHEMA = /^application\/(?:vnd\.aai\.asyncapi|schema\+|vnd\.oai\.openapi)/

/** The fields of an AsyncAPI message example, each validated against the message's schema of that name. */
const MESSAGE_FIELDS = ["payload", "headers"] as const

const messageField = (rules: ResolvedItemRules, site: SiteOf, field: "payload" | "headers"): boolean => {
  if (!rules.withoutSchema && site.value[field] === undefined) return false
  const format = site.value["schemaFormat"]
  return !rules.jsonSchemaFormatsOnly || field === "headers" || typeof format !== "string" || JSON_SCHEMA.test(format)
}

/** The items of an AsyncAPI message: each example's `payload` and `headers`, with every error. */
const messageItems = (rules: ResolvedItemRules, site: SiteOf): ExampleItem[] => {
  const examples = site.value["examples"]
  if (!Array.isArray(examples)) return []
  const scope = sideOf(rules, site.scope)
  const items: ExampleItem[] = []
  examples.forEach((example: unknown, index) => {
    for (const field of MESSAGE_FIELDS) {
      const value = getProp(example, field)
      if (value === undefined || !messageField(rules, site, field)) continue
      const at = [...site.at, "examples", index, field]
      items.push({ schema: toPointer([...site.at, field]), value, at, scope, member: field, allErrors: true })
    }
  })
  return items
}

/** A typed `nullable: true` schema's `example: null` (`skipNullOfNullable`). */
const nullOfNullable = (value: JsonObject): boolean =>
  value["nullable"] === true && value["example"] === null && value["type"] !== undefined

/** What every item of a schema site shares: the schema pointer, the side, where a compile issue goes. */
interface SchemaSite {
  readonly rules: ResolvedItemRules
  readonly site: SiteOf
  readonly schema: string
  readonly scope: Scope
  /** `{ erroredAt }` when compile issues go to the site's `schema` child, else empty. */
  readonly place: Pick<ExampleItem, "erroredAt">
}

const schemaItem = (s: SchemaSite, value: unknown, at: JsonPath, member: ExampleMember): ExampleItem => ({
  schema: s.schema,
  value,
  at,
  scope: s.scope,
  member,
  ...s.place,
})

/** The items of the `examples` array (`duplicatesAtFirstIndex`: at the index of the first equal entry). */
const arrayItems = (s: SchemaSite): ExampleItem[] => {
  const examples: unknown = s.site.value["examples"]
  if (!Array.isArray(examples)) return []
  const items: ExampleItem[] = []
  examples.forEach((entry: unknown, i) => {
    const index = s.rules.duplicatesAtFirstIndex ? examples.indexOf(entry) : i
    items.push(schemaItem(s, entry, [...s.site.at, "examples", index], "examples"))
  })
  return items
}

/** The item of one member (`example`, `x-example`, `default`), when the schema has it. */
const memberItems = (s: SchemaSite, member: ItemMember): ExampleItem[] => {
  const value = s.site.value
  if (!(member in value) || (member === "example" && s.rules.skipNullOfNullable && nullOfNullable(value))) return []
  return [schemaItem(s, read(value, member), [...s.site.at, member], member === "x-example" ? "example" : member)]
}

/** The items of a schema (also a GraphQL argument's or input field's `default`). */
const schemaItems = (rules: ResolvedItemRules, setup: FinderSetup, site: SiteOf): ExampleItem[] => {
  const place = setup.issueAtSchema && rules.erroredAtChild ? { erroredAt: [...site.at, "schema"] } : {}
  const schemaSite: SchemaSite = { rules, site, schema: toPointer(site.at), scope: sideOf(rules, site.scope), place }
  return rules.members.flatMap((member) =>
    member === "examples" ? arrayItems(schemaSite) : memberItems(schemaSite, member),
  )
}

const HOLDERS: ReadonlySet<SiteKind> = new Set(["oas:MediaType", "oas:Parameter", "oas:Header", "oas:Response"])

const NONE: Finder = () => []

/** The finder of a site kind for its rules (`null`: the kind has no items). */
export const finderOf = (kind: SiteKind, rules: ResolvedItemRules | null, setup: FinderSetup): Finder => {
  if (rules === null) return NONE
  if (HOLDERS.has(kind)) return (site) => holderItems(rules, setup, site)
  if (kind === "asyncapi:Message") return (site) => messageItems(rules, site)
  return (site) => schemaItems(rules, setup, site)
}
