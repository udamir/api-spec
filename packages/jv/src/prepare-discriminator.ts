// Prepares `discriminator` under Ajv's `discriminator` option as Redocly's Ajv fork (`@redocly/ajv`, the one Redocly
// CLI 2.87.0 bundles) compiles it; written from the tests and from the fork's observed behaviour. The tag property
// selects a branch of `oneOf` (else `anyOf`): a branch whose `$ref` a `mapping` value names takes those tag values,
// any other branch (its `$ref` followed one step) the `const` or `enum` of its tag property, read from its
// `properties` or else from the `properties` of an `allOf` member. The tag must be required at the top or in every
// such branch. What the fork throws becomes the node's compile issue, with the fork's message.

import { isObject } from "./base.ts"
import { K_MISSING } from "./constants.ts"
import type { Factory } from "./factory.ts"
import { addIssue, type Discriminator, type Raw, type SNode } from "./node.ts"
import type { CompileIssue } from "./types.ts"
import { childStep } from "./steps.ts"

/** A compile error of the fork: thrown out of the keyword, it ends the preparation. */
class Refusal {
  readonly issue: CompileIssue
  constructor(message: string, missing = false) {
    this.issue = { missing, message }
  }
}

/** The tag values found so far, each with its branch; the fork keeps them in a plain object. */
class TagValues {
  readonly mapping = new Map<string, number>()
  private readonly tagName: string
  constructor(tagName: string) {
    this.tagName = tagName
  }
  /** A value must be a string not seen before; the members of `Object.prototype` count as seen (a plain object's). */
  add(value: unknown, branch: number): void {
    if (typeof value !== "string" || this.mapping.has(value) || value in Object.prototype)
      throw new Refusal(`discriminator: "${this.tagName}" values must be unique strings`)
    this.mapping.set(value, branch)
  }
}

const includes = (required: unknown, tagName: string): boolean => Array.isArray(required) && required.includes(tagName)

/** The members of the branch's `allOf`: `null` when it is falsy, none when it is not an array. */
const allOfOf = (f: Factory, schema: Raw): readonly unknown[] | null => {
  const allOf = f.view(schema["allOf"])
  if (!allOf) return null
  return Array.isArray(allOf) ? allOf.map((member) => f.view(member)) : []
}

/** Reads `name` of a value as JavaScript's `value?.[name]` does (through the prototype, primitives boxed). */
const read = (value: unknown, name: string): unknown =>
  value === null || value === undefined ? undefined : Reflect.get(Object(value), name)

/**
 * The tag property's schema: from the branch's `properties`; with a truthy `allOf`, a falsy one there gives way to
 * the first truthy one in the `properties` of an `allOf` member.
 */
const tagSchema = (f: Factory, schema: Raw, tagName: string): unknown => {
  const own = f.view(read(f.view(schema["properties"]), tagName))
  const members = allOfOf(f, schema)
  if (members === null || own) return own
  for (const member of members) {
    const found = f.view(read(f.view(read(member, "properties")), tagName))
    if (found) return found
  }
  return undefined
}

/** The tag is required by the branch's `required` or by the `required` of one of its `allOf` members. */
const requiresTag = (f: Factory, schema: Raw, tagName: string): boolean =>
  includes(f.view(schema["required"]), tagName) ||
  (allOfOf(f, schema)?.some((member) => includes(f.view(read(member, "required")), tagName)) ?? false)

/** The fork's loop over the branches: tag values, and whether every branch requires the tag. */
class Preparation {
  readonly f: Factory
  readonly tagName: string
  readonly keyword: "anyOf" | "oneOf"
  readonly values: TagValues
  readonly mapping: Raw | null
  readonly topRequired: boolean
  tagRequired = true
  constructor(f: Factory, raw: Raw, tagName: string, mapping: unknown) {
    this.f = f
    this.tagName = tagName
    this.keyword = raw["oneOf"] !== undefined ? "oneOf" : "anyOf"
    this.values = new TagValues(tagName)
    this.mapping = isObject(mapping) ? mapping : null
    this.topRequired = includes(f.view(raw["required"]), tagName)
  }

  /** The `mapping` keys whose value is the branch's `$ref`. */
  private mappedKeys(branch: unknown): string[] {
    if (this.mapping === null || !isObject(branch)) return []
    const ref = branch["$ref"]
    if (typeof ref !== "string") return []
    const keys: string[] = []
    for (const key of Object.keys(this.mapping)) if (this.mapping[key] === ref) keys.push(key)
    return keys
  }

  /** The schema the fork reads a branch from: a `$ref` without other rules is followed one step. */
  private schemaOf(branch: unknown): unknown {
    if (!isObject(branch)) return branch
    const ref = branch["$ref"]
    if (typeof ref !== "string" || this.f.hasRules(branch, "$ref")) return branch
    const node = this.f.member(branch)
    const unresolved = node.kind === K_MISSING ? node.issues?.get("$ref") : undefined
    if (unresolved !== undefined) throw new Refusal(unresolved.message, unresolved.missing)
    return this.f.view(this.f.targetRaw(branch, ref))
  }

  private missing(): Refusal {
    return new Refusal(
      `discriminator: ${this.keyword} subschemas (or referenced schemas) must have "properties/${this.tagName}" or match mapping`,
    )
  }

  /** The schema of the branch's tag property; an array or `null` there is what the fork's code cannot read. */
  private tagProperty(schema: Raw): Raw {
    const property = tagSchema(this.f, schema, this.tagName)
    if (typeof property !== "object") throw this.missing()
    if (!isObject(property)) throw new Refusal("Cannot read properties of null (reading 'const')")
    return property
  }

  /** The `const` (when truthy) or else the `enum` values of the tag property, for branch `i`. */
  private addValues(property: Raw, i: number): void {
    const constant = this.f.view(property["const"])
    const enumerated = this.f.view(property["enum"])
    if (constant) this.values.add(constant, i)
    else if (Array.isArray(enumerated)) for (const value of enumerated) this.values.add(value, i)
    // a non-array `enum` adds nothing: Ajv's own check of the branch reports it
    else if (!enumerated) throw new Refusal(`discriminator: "properties/${this.tagName}" must have "const" or "enum"`)
  }

  branch(raw: unknown, i: number): void {
    const branch = this.f.view(raw)
    const keys = this.mappedKeys(branch)
    if (keys.length > 0) {
      for (const key of keys) this.values.add(key, i)
      return
    }
    const schema = this.schemaOf(branch)
    if (!isObject(schema)) throw this.missing()
    const property = this.tagProperty(schema)
    this.tagRequired &&= this.topRequired || requiresTag(this.f, schema, this.tagName)
    this.addValues(property, i)
  }
}

const prepare = (f: Factory, raw: Raw): Discriminator => {
  const discriminator = f.view(raw["discriminator"])
  if (!isObject(discriminator)) throw new Refusal('discriminator value must be ["object"]')
  const tagName = discriminator["propertyName"]
  if (typeof tagName !== "string") throw new Refusal("discriminator: requires propertyName")
  const keyword = raw["oneOf"] !== undefined ? "oneOf" : raw["anyOf"] !== undefined ? "anyOf" : null
  if (keyword === null) throw new Refusal("discriminator: requires oneOf or anyOf composite keyword")
  const list = f.view(raw[keyword])
  if (!Array.isArray(list)) throw new Refusal(`${keyword} value must be ["array"]`)
  const preparation = new Preparation(f, raw, tagName, f.view(discriminator["mapping"]))
  list.forEach((branch, i) => preparation.branch(branch, i))
  if (!preparation.tagRequired) throw new Refusal(`discriminator: "${tagName}" must be required`)
  return {
    tagName,
    keyword,
    mapping: preparation.values.mapping,
    branches: list.map((branch) => f.member(branch)),
    steps: list.map((_, i) => childStep(keyword, i, null)),
  }
}

/** The prepared `discriminator` of a schema, or `null` (no option, no keyword, or a compile issue recorded). */
export const prepareDiscriminator = (f: Factory, raw: Raw, node: SNode): Discriminator | null => {
  if (!f.discriminator || raw["discriminator"] === undefined) return null
  try {
    return prepare(f, raw)
  } catch (error) {
    /* v8 ignore next -- only refusals are thrown above */
    if (!(error instanceof Refusal)) throw error
    addIssue(node, "discriminator", error.issue)
    return null
  }
}
