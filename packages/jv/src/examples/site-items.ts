// The example values of media types, parameters, headers, OpenAPI 2.0 responses and AsyncAPI messages, with the
// schema each validates against: natively every written example (references followed, `externalValue` skipped), for
// Redocly as its `no-invalid-media-type-examples` and `no-invalid-parameter-examples` take them.

import { getProp, isPlainObject, type JsonObject, type JsonPath } from "../base.ts"
import type { Scope } from "../types.ts"
import { isRef, resolveRef, toPointer } from "./json.ts"
import type { ExampleItem, ExampleMember } from "./types.ts"

/** The value an Example Object carries: 3.2 `dataValue`, else `value` (Redocly's `getExampleValueToValidate`). */
const exampleValue = (example: unknown): { readonly value: unknown; readonly field: string } | undefined => {
  if (!isPlainObject(example)) return undefined
  if (example["dataValue"] !== undefined) return { value: example["dataValue"], field: "dataValue" }
  if (example["value"] !== undefined) return { value: example["value"], field: "value" }
  return undefined
}

/** A site that holds examples: its object, its path, the document, the member that holds the schema, the scope. */
export interface Holder {
  readonly value: JsonObject
  readonly at: JsonPath
  readonly root: unknown
  readonly member: string
  readonly scope: Scope
}

const item = (holder: Holder, value: unknown, at: JsonPath, member: ExampleMember): ExampleItem => ({
  schema: toPointer([...holder.at, holder.member]),
  value,
  at,
  scope: holder.scope,
  member,
  // Spectral's AsyncAPI functions validate message examples with every error
  allErrors: member === "payload" || member === "headers",
})

/** An item whose value was reached through a reference: other sites can reach it too (the validator memoizes it). */
const shared = (found: ExampleItem, written: unknown): ExampleItem =>
  isRef(written) ? { ...found, shared: true } : found

/** Native: `example`, and every member of an `examples` map (references followed, `externalValue` skipped). */
const nativeExamples = (holder: Holder): ExampleItem[] => {
  const { value, at, root } = holder
  const items: ExampleItem[] = []
  if ("example" in value) items.push(item(holder, value["example"], [...at, "example"], "example"))
  const examples = value["examples"]
  if (!isPlainObject(examples)) return items
  for (const [key, entry] of Object.entries(examples)) {
    const target = resolveRef(root, entry, [...at, "examples", key])
    const selected = exampleValue(target.value)
    if (selected === undefined || target.path === undefined || getProp(target.value, "externalValue") !== undefined)
      continue
    items.push(shared(item(holder, selected.value, [...target.path, selected.field], "examples"), entry))
  }
  return items
}

/** Native media types, parameters and headers (OpenAPI 3): their `schema` and examples. */
export const nativeHolderItems = (holder: Holder): ExampleItem[] =>
  holder.value["schema"] === undefined ? [] : nativeExamples(holder)

/** Native OpenAPI 2.0 response: `examples` by MIME type against the response `schema`. */
export const nativeResponse2Items = (holder: Holder): ExampleItem[] => {
  const examples = holder.value["examples"]
  if (holder.value["schema"] === undefined || !isPlainObject(examples)) return []
  const owner = { ...holder, scope: "response" as const }
  return Object.entries(examples).map(([mime, value]) =>
    item(owner, value, [...holder.at, "examples", mime], "examples"),
  )
}

const JSON_SCHEMA = /^application\/(?:vnd\.aai\.asyncapi|schema\+|vnd\.oai\.openapi)/

/** Native AsyncAPI message: each example's `payload` and `headers` against the message's schemas. */
export const nativeMessageItems = (holder: Holder): ExampleItem[] => {
  const { value: site, at } = holder
  const examples = site["examples"]
  if (!Array.isArray(examples)) return []
  const format = site["schemaFormat"]
  const items: ExampleItem[] = []
  examples.forEach((example: unknown, index) => {
    for (const field of ["payload", "headers"] as const) {
      const value = getProp(example, field)
      const json = field === "headers" || typeof format !== "string" || JSON_SCHEMA.test(format)
      if (value === undefined || site[field] === undefined || !json) continue
      const owner = { ...holder, member: field, scope: "none" as const }
      items.push(item(owner, value, [...at, "examples", index, field], field))
    }
  })
  return items
}

/** Redocly's media type: `example`, else each `examples` member (a `$ref` followed to its own place). */
export const redoclyMediaItems = (holder: Holder): ExampleItem[] => {
  const { value, at, root } = holder
  if (holder.scope === "none" || value["schema"] === undefined) return []
  if (value["example"] !== undefined) {
    // the media type's own `example` is resolved when it is a `$ref` (Redocly's `resolveAndValidateExample`)
    const target = resolveRef(root, value["example"], [...at, "example"])
    return target.path === undefined
      ? []
      : [shared(item(holder, target.value, target.path, "example"), value["example"])]
  }
  const examples = value["examples"]
  if (!isPlainObject(examples)) return []
  return Object.entries(examples).flatMap(([key, entry]) => {
    const target = resolveRef(root, entry, [...at, "examples", key])
    const selected = exampleValue(target.value)
    return selected === undefined || target.path === undefined
      ? []
      : [shared(item(holder, selected.value, [...target.path, selected.field], "examples"), entry)]
  })
}

/** Redocly's parameter: `example` and each `examples` member as written (a `$ref` member has no value). */
export const redoclyParameterItems = (holder: Holder): ExampleItem[] => {
  const { value, at } = holder
  const owner = { ...holder, scope: "request" as const }
  const items: ExampleItem[] = []
  if (value["example"] !== undefined) items.push(item(owner, value["example"], [...at, "example"], "example"))
  const examples: JsonObject | undefined = isPlainObject(value["examples"]) ? value["examples"] : undefined
  for (const [key, entry] of Object.entries(examples ?? {})) {
    const selected = exampleValue(entry)
    if (selected !== undefined)
      items.push(item(owner, selected.value, [...at, "examples", key, selected.field], "examples"))
  }
  return value["schema"] === undefined ? [] : items
}
