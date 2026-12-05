// The example values of media types, parameters, headers, OpenAPI 2.0 responses and AsyncAPI 2 messages, with the
// schema each validates against: natively every written example (references followed, `externalValue` skipped), for
// the Redocly profile as Redocly's `no-invalid-media-type-examples` and `no-invalid-parameter-examples` take them.

import { getProp, isPlainObject, toPointer, type JsonObject, type JsonPath, type ModelNode } from "@fast-lint/core"
import type { Scope } from "@fast-lint/validator"
import { resolveRef } from "../resolve.ts"
import type { Site } from "../sites.ts"
import type { ExampleItem } from "./checkers.ts"

/** The value an Example Object carries: 3.2 `dataValue`, else `value` (Redocly's `getExampleValueToValidate`). */
const exampleValue = (example: unknown): { readonly value: unknown; readonly field: string } | undefined => {
  if (!isPlainObject(example)) return undefined
  if (example["dataValue"] !== undefined) return { value: example["dataValue"], field: "dataValue" }
  if (example["value"] !== undefined) return { value: example["value"], field: "value" }
  return undefined
}

/** The owner of examples: its site, the member that holds the schema, the scope (the pointer made per item). */
interface Holder {
  readonly site: Site
  readonly root: unknown
  readonly member: string
  readonly scope: Scope
}

const item = (holder: Holder, value: unknown, path: JsonPath, allErrors = false): ExampleItem => ({
  schema: toPointer([...holder.site.path, holder.member]),
  value,
  path,
  scope: holder.scope,
  allErrors,
})

/** Native: `example`, and every member of an `examples` map (references followed, `externalValue` skipped). */
const nativeExamples = (holder: Holder): ExampleItem[] => {
  const { site, root } = holder
  const items: ExampleItem[] = []
  if ("example" in site.value) items.push(item(holder, site.value["example"], [...site.path, "example"]))
  const examples = site.value["examples"]
  if (!isPlainObject(examples)) return items
  for (const [key, entry] of Object.entries(examples)) {
    const target = resolveRef(root, entry, [...site.path, "examples", key])
    const selected = exampleValue(target.value)
    if (selected === undefined || target.path === undefined || getProp(target.value, "externalValue") !== undefined)
      continue
    items.push(item(holder, selected.value, [...target.path, selected.field]))
  }
  return items
}

/** The scope of a node: the model's (callbacks and webhooks inverted), none outside operations. */
const scopeOf = (node: ModelNode): Scope => node.scope ?? "none"

const holder = (site: Site, root: unknown, member: string, scope: Scope): Holder => ({
  site,
  root,
  member,
  scope,
})

/** Native media types, parameters and headers (OpenAPI 3): their `schema` and examples. */
export const nativeHolderItems = (site: Site, root: unknown): ExampleItem[] =>
  site.value["schema"] === undefined ? [] : nativeExamples(holder(site, root, "schema", scopeOf(site.node)))

/** Native OpenAPI 2.0 response: `examples` by MIME type against the response `schema`. */
export const nativeResponse2Items = (site: Site, root: unknown): ExampleItem[] => {
  const examples = site.value["examples"]
  if (site.value["schema"] === undefined || !isPlainObject(examples)) return []
  const owner = holder(site, root, "schema", "response")
  return Object.entries(examples).map(([mime, value]) => item(owner, value, [...site.path, "examples", mime]))
}

const JSON_SCHEMA = /^application\/(?:vnd\.aai\.asyncapi|schema\+|vnd\.oai\.openapi)/

/** Native AsyncAPI 2 message: each example's `payload` and `headers` against the message's schemas. */
export const nativeMessageItems = (site: Site, root: unknown): ExampleItem[] => {
  const examples = site.value["examples"]
  if (!Array.isArray(examples)) return []
  const format = site.value["schemaFormat"]
  const items: ExampleItem[] = []
  examples.forEach((example: unknown, index) => {
    for (const field of ["payload", "headers"]) {
      const value = getProp(example, field)
      const json = field === "headers" || typeof format !== "string" || JSON_SCHEMA.test(format)
      if (value === undefined || site.value[field] === undefined || !json) continue
      items.push(item(holder(site, root, field, "none"), value, [...site.path, "examples", index, field], true))
    }
  })
  return items
}

const REDOCLY_SCOPES: ReadonlyMap<string, Scope> = new Map([
  ["oas:Parameter", "request"],
  ["oas:RequestBody", "request"],
  ["oas:Response", "response"],
])

/** Redocly's `apiContext` of a media type: of its nearest Parameter, RequestBody or Response; none elsewhere. */
const redoclyScope = (node: ModelNode): Scope | undefined => {
  for (let current = node.parent(); current !== undefined; current = current.parent()) {
    const scope = REDOCLY_SCOPES.get(current.kind)
    if (scope !== undefined) return scope
  }
  return undefined
}

/** Redocly's media type: `example`, else each `examples` member (a `$ref` followed to its own place). */
export const redoclyMediaItems = (site: Site, root: unknown): ExampleItem[] => {
  const scope = redoclyScope(site.node)
  if (scope === undefined || site.value["schema"] === undefined) return []
  const owner = holder(site, root, "schema", scope)
  if (site.value["example"] !== undefined) {
    // the media type's own `example` is resolved when it is a `$ref` (Redocly's `resolveAndValidateExample`)
    const target = resolveRef(root, site.value["example"], [...site.path, "example"])
    return target.path === undefined ? [] : [item(owner, target.value, target.path)]
  }
  const examples = site.value["examples"]
  if (!isPlainObject(examples)) return []
  return Object.entries(examples).flatMap(([key, entry]) => {
    const target = resolveRef(root, entry, [...site.path, "examples", key])
    const selected = exampleValue(target.value)
    return selected === undefined || target.path === undefined
      ? []
      : [item(owner, selected.value, [...target.path, selected.field])]
  })
}

/** Redocly's parameter: `example` and each `examples` member as written (a `$ref` member has no value). */
export const redoclyParameterItems = (site: Site, root: unknown): ExampleItem[] => {
  const owner = holder(site, root, "schema", "request")
  const items: ExampleItem[] = []
  if (site.value["example"] !== undefined) items.push(item(owner, site.value["example"], [...site.path, "example"]))
  const examples: JsonObject | undefined = isPlainObject(site.value["examples"]) ? site.value["examples"] : undefined
  for (const [key, entry] of Object.entries(examples ?? {})) {
    const selected = exampleValue(entry)
    if (selected !== undefined) items.push(item(owner, selected.value, [...site.path, "examples", key, selected.field]))
  }
  return site.value["schema"] === undefined ? [] : items
}
