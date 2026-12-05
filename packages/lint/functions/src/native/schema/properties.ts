// Checks of a schema's `properties`: Redocly's `required-string-property-missing-min-length` and
// `scalar-property-missing-example` (Redocly CLI 2.87.0, MIT). A property written as a `$ref` is checked through
// its target, reported at the property's key. The Redocly profile of the first is `min-length-redocly.ts`.

import { isPlainObject, type JsonObject, type NativeRule } from "@aspec/lint-core"
import {
  hasVendorFacet,
  noOptions,
  type NativeRuleImplementation,
  type NativeRuleRequest,
  PLAIN,
} from "./implementation.ts"
import { resolveRef } from "./resolve.ts"
import { redoclyMinLength } from "./min-length-redocly.ts"
import type { Checked, SiteState } from "./sites.ts"
import { portedSiteRule } from "./tree-sites.ts"
import { REDOCLY_DOCS, truthy } from "./values.ts"
import { quote } from "../messages.ts"

const FAMILIES = ["openapi"] as const

/** A property: its key and its schema (a `$ref` followed). */
interface Property {
  readonly name: string
  readonly schema: unknown
}

const propertiesOf = (site: Checked): Property[] => {
  const properties = site.value["properties"]
  if (!isPlainObject(properties)) return []
  const root = site.root
  return Object.entries(properties).map(([name, value]) => ({ name, schema: resolveRef(root, value).value }))
}

const checkMinLength = (site: Checked): void => {
  const required = site.value["required"]
  if (!Array.isArray(required)) return
  const names = new Set<unknown>(required)
  for (const { name, schema } of propertiesOf(site)) {
    if (!names.has(name) || !isPlainObject(schema) || schema["type"] !== "string") continue
    if (!truthy(schema["minLength"]))
      site.report(["properties", name], `Required string property ${quote(name)} has no "minLength"`, { onKey: true })
  }
}

const SCALAR_TYPES = new Set<unknown>(["string", "integer", "number", "boolean", "null"])

/** Redocly's `isScalarSchema`: a scalar type (or only scalar types), no composition, not binary. */
const isScalar = (schema: JsonObject): boolean => {
  const type = schema["type"]
  if (!truthy(type)) return false
  if (truthy(schema["allOf"]) || truthy(schema["anyOf"]) || truthy(schema["oneOf"])) return false
  if (schema["format"] === "binary") return false
  return Array.isArray(type) ? type.every((item: unknown) => SCALAR_TYPES.has(item)) : SCALAR_TYPES.has(type)
}

/** Redocly's message of a scalar property without an example, or fast-lint's (`docs/rule-messages.md`). */
const exampleMessage = (name: string, plural: boolean, redocly: boolean): string => {
  if (redocly) return `Scalar property should have "example"${plural ? ' or "examples"' : ""} defined.`
  return `Scalar property ${quote(name)} has ${plural ? 'neither "example" nor "examples"' : 'no "example"'}`
}

const checkExamples = (site: Checked, redocly: boolean): void => {
  const plural = site.version === "oas3_1" || site.version === "oas3_2"
  for (const property of propertiesOf(site)) {
    const schema = property.schema
    if (!isPlainObject(schema) || !isScalar(schema)) continue
    if (schema["example"] === undefined && schema["examples"] === undefined)
      site.report(["properties", property.name], exampleMessage(property.name, plural, redocly), { onKey: true })
  }
}

interface PropertyRule {
  readonly name: string
  readonly docs: string
  readonly check: (site: Checked, redocly: boolean) => void
}

const propertyRule = ({ name, docs, check }: PropertyRule): NativeRuleImplementation => ({
  ...PLAIN,
  families: FAMILIES,
  create: (request): NativeRule<SiteState> => {
    noOptions(name, request.options)
    return portedSiteRule({
      name,
      kinds: ["oas:Schema"],
      families: FAMILIES,
      documentationUrl: `${REDOCLY_DOCS}/oas/${docs}`,
      xWebhooks: hasVendorFacet(request, "x-webhooks"),
      check: (site) => check(site, request.profile === "redocly"),
    })
  },
})

const minLength = propertyRule({
  name: "required-string-property-missing-min-length",
  docs: "required-string-property-missing-min-length",
  check: checkMinLength,
})

export const requiredStringPropertyMissingMinLength: NativeRuleImplementation = {
  ...minLength,
  create: (request: NativeRuleRequest) => {
    if (request.profile !== "redocly") return minLength.create(request)
    noOptions("required-string-property-missing-min-length", request.options)
    return redoclyMinLength()
  },
}

export const scalarPropertyMissingExample = propertyRule({
  name: "scalar-property-missing-example",
  docs: "scalar-property-missing-example",
  check: checkExamples,
})
