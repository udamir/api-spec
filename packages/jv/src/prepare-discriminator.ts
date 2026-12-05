// `discriminator` with Ajv's `discriminator` option, as Redocly's Ajv fork (`@redocly/ajv`, the one Redocly CLI 2.87.0
// bundles) compiles it: the tag property names a branch of `oneOf` (else `anyOf`); a branch whose `$ref` a `mapping`
// value names takes those tag values, any other branch (its `$ref` resolved) the `const` or `enum` of its tag property
// (in `properties`, or in the `properties` of an `allOf` member); the tag must be required at the top or in every
// branch. What the fork throws becomes the node's compile issue, with its message.

import { isObject } from "@fast-lint/core"
import type { Factory } from "./factory.ts"
import { addIssue, type Discriminator, type Raw, type SNode } from "./node.ts"
import { childStep } from "./steps.ts"

/** What the fork throws while it compiles the keyword. */
class DiscriminatorIssue extends Error {
  readonly missing: boolean
  constructor(message: string, missing = false) {
    super(message)
    this.missing = missing
  }
}

const hasRequired = (schema: unknown, tag: string): boolean =>
  isObject(schema) && Array.isArray(schema["required"]) && schema["required"].includes(tag)

/** The fork's required check: the schema's own `required`, or that of an `allOf` member as written. */
const requires = (schema: Raw, tag: string): boolean => {
  const allOf = schema["allOf"]
  return hasRequired(schema, tag) || (Array.isArray(allOf) && allOf.some((member: unknown) => hasRequired(member, tag)))
}

/** The tag property of a branch: in its `properties`, else in the first `allOf` member's that has it. */
const tagProperty = (schema: Raw, tag: string): unknown => {
  const own = isObject(schema["properties"]) ? schema["properties"][tag] : undefined
  const allOf = schema["allOf"]
  if (own || !allOf) return own
  if (!Array.isArray(allOf)) return undefined
  const member = (allOf as unknown[]).find(
    (item) => isObject(item) && isObject(item["properties"]) && item["properties"][tag],
  )
  return isObject(member) && isObject(member["properties"]) ? member["properties"][tag] : undefined
}

interface Build {
  readonly f: Factory
  readonly tag: string
  readonly keyword: "anyOf" | "oneOf"
  readonly mapping: Map<string, number>
}

/** The fork's `addMapping`: unique string values (`in` an object literal: inherited names count as taken). */
const addValue = (build: Build, value: unknown, index: number): void => {
  if (typeof value !== "string" || build.mapping.has(value) || value in {})
    throw new DiscriminatorIssue(`discriminator: "${build.tag}" values must be unique strings`)
  build.mapping.set(value, index)
}

const addValues = (build: Build, property: Raw, index: number): void => {
  const values: unknown = property["enum"]
  if (property["const"]) addValue(build, property["const"], index)
  else if (values)
    for (const value of Array.isArray(values) ? (values as readonly unknown[]) : []) addValue(build, value, index)
  else throw new DiscriminatorIssue(`discriminator: "properties/${build.tag}" must have "const" or "enum"`)
}

/** The tag values `mapping` gives a branch written as `$ref`. */
const mapped = (mapping: unknown, ref: unknown): string[] =>
  typeof ref === "string" && ref !== "" && isObject(mapping)
    ? Object.keys(mapping).filter((key) => mapping[key] === ref)
    : []

/** Adds the tag values of one branch; true when the branch counts for the required check. */
const addBranch = (build: Build, mapping: unknown, written: unknown, index: number): boolean | undefined => {
  const branch = build.f.view(written)
  const ref = isObject(branch) ? branch["$ref"] : undefined
  const names = mapped(mapping, ref)
  if (names.length > 0) {
    for (const name of names) addValue(build, name, index)
    return undefined
  }
  const schema = branchSchema(build.f, branch, ref)
  const property = isObject(schema) ? tagProperty(schema, build.tag) : undefined
  if (!isObject(schema) || typeof property !== "object")
    throw new DiscriminatorIssue(
      `discriminator: ${build.keyword} subschemas (or referenced schemas) must have "properties/${build.tag}" or match mapping`,
    )
  if (!isObject(property)) throw new DiscriminatorIssue("Cannot read properties of null (reading 'const')")
  addValues(build, property, index)
  return requires(schema, build.tag)
}

/** A branch, or the target of its `$ref` when the branch has no other keyword with rules. */
const branchSchema = (f: Factory, branch: unknown, ref: unknown): unknown => {
  if (typeof ref !== "string" || ref === "" || !isObject(branch) || f.hasRules(branch, "$ref")) return branch
  const schema = f.targetRaw(branch, ref)
  if (schema === undefined) throw new DiscriminatorIssue(`can't resolve reference ${ref} from id #`, true)
  return schema
}

const build = (f: Factory, raw: Raw, schema: Raw): Discriminator => {
  const tag = schema["propertyName"]
  if (typeof tag !== "string") throw new DiscriminatorIssue("discriminator: requires propertyName")
  const keyword = raw["oneOf"] ? "oneOf" : raw["anyOf"] ? "anyOf" : undefined
  if (keyword === undefined) throw new DiscriminatorIssue("discriminator: requires oneOf or anyOf composite keyword")
  const list = raw[keyword]
  const branches: readonly unknown[] = Array.isArray(list) ? list : []
  const state: Build = { f, tag, keyword, mapping: new Map() }
  const top = hasRequired(raw, tag)
  let required = true
  branches.forEach((branch, index) => {
    const counts = addBranch(state, f.view(schema["mapping"]), branch, index)
    if (counts !== undefined) required = required && (top || counts)
  })
  if (!required) throw new DiscriminatorIssue(`discriminator: "${tag}" must be required`)
  return {
    tagName: tag,
    keyword,
    mapping: state.mapping,
    branches: branches.map((branch) => f.node(branch)),
    steps: branches.map((_, index) => childStep(keyword, index, null)),
  }
}

/** The prepared `discriminator` of a schema (Ajv's option on), or `null` with the fork's compile issue recorded. */
export const prepareDiscriminator = (f: Factory, raw: Raw, node: SNode): Discriminator | null => {
  const schema = f.view(raw["discriminator"])
  if (!f.discriminator || schema === undefined) return null
  try {
    if (!isObject(schema)) throw new DiscriminatorIssue('discriminator value must be ["object"]')
    return build(f, raw, schema)
  } catch (error) {
    /* v8 ignore next -- every throw above is a DiscriminatorIssue */
    if (!(error instanceof DiscriminatorIssue)) throw error
    addIssue(node, "discriminator", { missing: error.missing, message: error.message })
    return null
  }
}
