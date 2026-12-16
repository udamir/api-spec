// Object keywords: maxProperties, minProperties, required, propertyNames, additionalProperties, dependencies,
// properties, patternProperties, dependentRequired, dependentSchemas, unevaluatedProperties.

import { isObject, isString, itemAt, type JsonObject } from "../../core/base.ts"
import { VOCAB_2019 } from "../../core/constants.ts"
import { hasAny, numberAt, type Factory } from "../factory.ts"
import { addIssue, DependentSchema, KeyPattern, ObjKw, PropEntry, Step, type Raw, type SNode } from "../node.ts"
import { prepareDiscriminator } from "./discriminator.ts"
import { childStep } from "../../runtime/steps.ts"

const KEYWORDS_7 = [
  "maxProperties",
  "minProperties",
  "required",
  "propertyNames",
  "additionalProperties",
  "dependencies",
  "properties",
  "patternProperties",
]
const KEYWORDS_2019 = [...KEYWORDS_7, "dependentRequired", "dependentSchemas", "unevaluatedProperties"]

/** The property names of a schema map: own keys except `__proto__`. */
const propertyNames = (map: JsonObject): string[] => Object.keys(map).filter((key) => key !== "__proto__")

const NEVER = /(?!)/

const prepareProperties = (f: Factory, raw: Raw, k: ObjKw): void => {
  const properties = raw["properties"]
  if (!isObject(properties)) return
  const names = propertyNames(properties)
  k.propsRaw = properties
  k.propKeys = names
  k.propNodes = names.map((name) => f.member(properties[name]))
  k.propSteps = names.map((name) => childStep("properties", name, name))
  k.entries = names.map((name, i) => new PropEntry(name, itemAt(k.propNodes, i), itemAt(k.propSteps, i)))
  k.protoOwn = names.length > 8 && Object.prototype.hasOwnProperty.call(properties, "__proto__")
  if (names.length >= INDEXED && !names.some((name) => name in Object.prototype))
    k.propIndex = new Map(names.map((name, i) => [name, i]))
}

/** From this many `properties` names on, present properties are looked up from the object's keys. */
const INDEXED = 8

const preparePatterns = (f: Factory, raw: Raw, node: SNode, k: ObjKw): void => {
  const patterns = raw["patternProperties"]
  if (!isObject(patterns)) return
  const sources = propertyNames(patterns)
  k.patternSrcs = sources
  k.patternNodes = sources.map((source) => f.member(patterns[source]))
  k.patternSteps = sources.map((source) => new Step(childStep("patternProperties", source, null).seg, "", true, true))
  k.patterns = sources.map((source) => {
    const re = f.regex(source)
    if (typeof re !== "string") return re
    addIssue(node, `patternProperties:${source}`, { missing: false, message: re })
    return NEVER
  })
  k.keyPatterns = sources.map(
    (source, i) =>
      new KeyPattern(
        itemAt(k.patterns, i),
        literalPrefix(source),
        itemAt(k.patternNodes, i),
        itemAt(k.patternSteps, i),
      ),
  )
}

/** `^` followed by characters that match only themselves (with or without the `u` flag). */
const LITERAL_PREFIX = /^\^[\w\- !"#%&',/:;<=>@`~]*$/

/** The prefix a pattern matches exactly (such a pattern always compiles), or `null`. */
const literalPrefix = (source: string): string | null => (LITERAL_PREFIX.test(source) ? source.slice(1) : null)

const propertyDeps = (map: JsonObject): (readonly [string, readonly string[]])[] =>
  propertyNames(map).flatMap((name) => {
    const deps = map[name]
    return Array.isArray(deps) ? [[name, deps.filter(isString)] as const] : []
  })

const schemaDeps = (f: Factory, map: JsonObject, keyword: string): DependentSchema[] =>
  propertyNames(map).flatMap((name) => {
    const schema = map[name]
    if (Array.isArray(schema)) return []
    return [new DependentSchema(name, f.member(schema), childStep(keyword, name, null, keyword === "dependencies"))]
  })

const prepareDependencies = (f: Factory, raw: Raw, k: ObjKw): void => {
  const dependencies = raw["dependencies"]
  if (isObject(dependencies)) {
    k.depsProp = propertyDeps(dependencies)
    k.depsSchema = schemaDeps(f, dependencies, "dependencies")
  }
  if (f.vocab < VOCAB_2019) return
  const required = raw["dependentRequired"]
  if (isObject(required)) k.depReq = propertyDeps(required)
  const schemas = raw["dependentSchemas"]
  if (isObject(schemas)) k.depSchemas = schemaDeps(f, schemas, "dependentSchemas")
}

const hasObjectKeywords = (f: Factory, raw: Raw, modern: boolean): boolean =>
  (f.discriminator && raw["discriminator"] !== undefined) || hasAny(raw, modern ? KEYWORDS_2019 : KEYWORDS_7)

export const prepareObject = (f: Factory, raw: Raw, node: SNode): ObjKw | null => {
  const modern = f.vocab >= VOCAB_2019
  if (!hasObjectKeywords(f, raw, modern)) return null
  const k = new ObjKw()
  k.maxProps = numberAt(raw, "maxProperties")
  k.minProps = numberAt(raw, "minProperties")
  const required = raw["required"]
  if (Array.isArray(required)) k.required = required.filter(isString)
  if (raw["propertyNames"] !== undefined) k.propertyNames = f.node(raw["propertyNames"])
  if (raw["additionalProperties"] !== undefined) k.addProps = f.node(raw["additionalProperties"])
  prepareDependencies(f, raw, k)
  prepareProperties(f, raw, k)
  preparePatterns(f, raw, node, k)
  k.patternsNoBreak = modern && raw["additionalProperties"] === undefined
  if (modern && raw["unevaluatedProperties"] !== undefined) k.unevaluated = f.node(raw["unevaluatedProperties"])
  k.discr = prepareDiscriminator(f, raw, node)
  return k
}
