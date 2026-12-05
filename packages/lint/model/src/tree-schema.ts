// The recursive JSON Schema kind tree, mounted at every schema position. The dialect is a parameter of the tree.

import type { FormatFamily } from "@aspec/lint-core"
import { extend, KIND_PREFIX, listOf, mapOf, rule, variant, type KindRule } from "./rules.ts"

/** `oas2` Swagger 2.0, `oas3.0` OpenAPI 3.0, `draft7` AsyncAPI 2.x/3.x, `2020-12` OpenAPI 3.1+. */
export type SchemaDialect = "oas2" | "oas3.0" | "draft7" | "2020-12"

/** Rules every tree of a family shares: values (enum items, examples, defaults) and small leaf objects. */
export interface LeafRules {
  readonly enumValues: KindRule
  readonly exampleValue: KindRule
  readonly exampleValues: KindRule
  readonly defaultValue: KindRule
  readonly externalDocs: KindRule
}

export const leafRules = (family: FormatFamily): LeafRules => {
  const prefix = KIND_PREFIX[family]
  const exampleValue = rule(`${prefix}:ExampleValue`, family, { labels: ["Example"], primitive: true })
  return {
    enumValues: listOf(
      rule(`${prefix}:EnumValue`, family, { labels: ["EnumValue"], primitive: true, name: "value", type: "literal" }),
    ),
    exampleValue,
    exampleValues: listOf(exampleValue),
    defaultValue: rule(`${prefix}:DefaultValue`, family, { labels: ["Example"], primitive: true }),
    externalDocs: rule(`${prefix}:ExternalDocs`, family),
  }
}

/** The schema rules of a dialect: `schema` at unnamed positions, `field` at `properties/*`, `type` for components. */
export interface SchemaRules {
  readonly schema: KindRule
  readonly field: KindRule
  readonly type: KindRule
  /** `type` for every member of a named-schema map (`components/schemas`, `definitions`). */
  readonly types: KindRule
}

const APPLICATORS: Readonly<Record<SchemaDialect, readonly string[]>> = {
  oas2: ["additionalProperties"],
  "oas3.0": ["additionalProperties", "not"],
  draft7: ["additionalProperties", "additionalItems", "contains", "propertyNames", "if", "then", "else", "not"],
  "2020-12": [
    "additionalProperties",
    "items",
    "contains",
    "propertyNames",
    "if",
    "then",
    "else",
    "not",
    "unevaluatedItems",
    "unevaluatedProperties",
    "contentSchema",
  ],
}

const LISTS: Readonly<Record<SchemaDialect, readonly string[]>> = {
  oas2: ["allOf"],
  "oas3.0": ["allOf", "oneOf", "anyOf"],
  draft7: ["allOf", "oneOf", "anyOf"],
  "2020-12": ["allOf", "oneOf", "anyOf", "prefixItems"],
}

const MAPS: Readonly<Record<SchemaDialect, readonly string[]>> = {
  oas2: [],
  "oas3.0": [],
  draft7: ["patternProperties", "definitions"],
  "2020-12": ["patternProperties", "$defs", "dependentSchemas"],
}

const openapiChildren = (family: FormatFamily, dialect: SchemaDialect): Record<string, KindRule> => {
  if (family !== "openapi") return {}
  const prefix = KIND_PREFIX[family]
  const children: Record<string, KindRule> = { xml: rule(`${prefix}:XML`, family) }
  if (dialect !== "oas2") children["discriminator"] = rule(`${prefix}:Discriminator`, family)
  return children
}

const valueChildren = (leaves: LeafRules, dialect: SchemaDialect): Record<string, KindRule> => {
  const children: Record<string, KindRule> = {
    enum: leaves.enumValues,
    default: leaves.defaultValue,
    externalDocs: leaves.externalDocs,
  }
  if (dialect !== "draft7") children["example"] = leaves.exampleValue
  if (dialect === "draft7" || dialect === "2020-12") children["examples"] = leaves.exampleValues
  return children
}

/** Builds the recursive schema tree of a dialect for a family. */
export const schemaRules = (family: FormatFamily, dialect: SchemaDialect, leaves: LeafRules): SchemaRules => {
  const schema = rule(`${KIND_PREFIX[family]}:Schema`, family, {
    enumLike: true,
    type: "schema",
    refSiblings: dialect === "2020-12",
    deprecatable: dialect !== "oas2",
    scopeFree: true,
  })
  const named = variant(schema, { name: "key" })
  const field = variant(schema, { labels: ["Field"], name: "key", required: "parentList" })
  const list = listOf(schema)
  const children: Record<string, KindRule> = {
    properties: mapOf(field),
    ...valueChildren(leaves, dialect),
    ...openapiChildren(family, dialect),
  }
  for (const key of APPLICATORS[dialect]) children[key] = schema
  for (const key of LISTS[dialect]) children[key] = list
  for (const key of MAPS[dialect]) children[key] = mapOf(named)
  if (dialect !== "2020-12") children["items"] = variant(schema, { onArray: list })
  if (dialect === "draft7") children["dependencies"] = mapOf(variant(schema, { onArray: rule("", family) }))
  extend(schema, { children })
  const type = variant(schema, { labels: ["Type"], name: "key" })
  return { schema, field, type, types: mapOf(type) }
}
