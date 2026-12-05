// The example values a schema holds about itself: natively `example` (OpenAPI), `examples` items (JSON Schema
// 2019-09+: OpenAPI 3.1+, AsyncAPI, Arazzo) and `default`; for Redocly `examples` items (at the index of their first
// equal, Redocly's `indexOf`) then `example`; GraphAPI arguments' and input fields' `default`.

import type { JsonObject, JsonPath } from "../base.ts"
import { toPointer } from "./json.ts"
import type { ExampleItem, ExampleVersion } from "./types.ts"

const OPENAPI_DRAFT4: ReadonlySet<ExampleVersion> = new Set(["oas2", "oas3_0"])
const NO_EXAMPLE: ReadonlySet<ExampleVersion> = new Set(["async2", "async3", "arazzo1"])

/** Native: `example` (OpenAPI), `examples` items (versions with the keyword), `default`; selected by member. */
export const nativeSchemaItems = (value: JsonObject, at: JsonPath, version: ExampleVersion): ExampleItem[] => {
  if (!("example" in value) && !("examples" in value) && !("default" in value)) return []
  const schema = toPointer(at)
  const items: ExampleItem[] = []
  if (!NO_EXAMPLE.has(version) && "example" in value)
    items.push({ schema, value: value["example"], at: [...at, "example"], scope: "none", member: "example" })
  const examples = value["examples"]
  if (!OPENAPI_DRAFT4.has(version) && Array.isArray(examples))
    examples.forEach((example: unknown, index) =>
      items.push({ schema, value: example, at: [...at, "examples", index], scope: "none", member: "examples" }),
    )
  if ("default" in value)
    items.push({ schema, value: value["default"], at: [...at, "default"], scope: "none", member: "default" })
  return items
}

/**
 * Redocly's items: `examples` items (at the index of their first equal, Redocly's `indexOf`), then `example` (not a
 * `null` example of a nullable typed schema); a schema its Ajv cannot compile is reported at the schema's `schema`
 * child (`parentLocation.child('schema')`).
 */
export const redoclySchemaItems = (value: JsonObject, at: JsonPath): ExampleItem[] => {
  const items: ExampleItem[] = []
  const examples = value["examples"]
  const example = value["example"]
  if (!Array.isArray(examples) && example === undefined) return items
  const schema = toPointer(at)
  const erroredAt = [...at, "schema"]
  if (Array.isArray(examples))
    for (const entry of examples as unknown[])
      items.push({
        schema,
        value: entry,
        at: [...at, "examples", examples.indexOf(entry)],
        scope: "none",
        member: "examples",
        erroredAt,
      })
  const nullable = value["nullable"] === true && example === null && value["type"] !== undefined
  if (example !== undefined && !nullable)
    items.push({ schema, value: example, at: [...at, "example"], scope: "none", member: "example", erroredAt })
  return items
}

/** A GraphAPI argument's or input field's `default`, against the argument's type (the converted schema there). */
export const graphApiItems = (value: JsonObject, at: JsonPath): ExampleItem[] =>
  "default" in value
    ? [{ schema: toPointer(at), value: value["default"], at: [...at, "default"], scope: "none", member: "default" }]
    : []
