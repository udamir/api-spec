// Standalone validation that reproduces the behaviour of Spectral's `schema` function, or of another engine through
// the core parameters (parameters.ts): the dialect from the option or `$schema`, one of Spectral's Ajv instances per
// dialect and allErrors setting, schemas prepared once and cached by object identity (or by `$id`, as
// `ajv.getSchema($id)` does), then Ajv's errors, compile errors or Spectral's results.

import { isObject, itemAt, type JsonObject, type Segment } from "./base.ts"
import { Compiler } from "./compiler.ts"
import { instanceOf, resolveDialect } from "./dialect.ts"
import { compileIssue } from "./compile-issue.ts"
import { replayFor } from "./replay.ts"
import { MetaValidator, metaRegistry, schemaInvalid, type MetaRegistry } from "./meta.ts"
import { normalizeId, resolveUri } from "./uri.ts"
import type { Instance } from "./meta-schemas.ts"
import { resolveCore, SCHEMA_DEFAULTS, type Core, type CoreParameters } from "./parameters.ts"
import { PreparedSchema } from "./prepared.ts"
import { Resources } from "./resources.ts"
import { rewriteNullable, schemaResults } from "./spectral-results.ts"
import type { AjvError, CheckResult, CompileIssue, DialectName, SchemaFunctionOptions, SchemaResult } from "./types.ts"
import { VOCAB_4 } from "./constants.ts"
import { issueOf } from "./overflow.ts"

/**
 * Options of a `SchemaValidator`: the core parameters (the defaults are Spectral's `schema` function; spread
 * `presets.ajv` for a plain Ajv) and the schemas Ajv knows by key.
 */
export interface SchemaValidatorOptions extends CoreParameters {
  /** Schemas Ajv knows by key or URI (`ajv.addSchema(schema, key)`), for references from the validated schemas. */
  readonly schemas?: Readonly<Record<string, unknown>>
}

/** Options of one standalone check. */
export interface StandaloneCheck {
  /** The dialect (Spectral's `schema` function option); `auto` or none: from `$schema`, else `defaultDialect`. */
  readonly dialect?: DialectName
  /** Ajv's `allErrors`: every error instead of the first. */
  readonly allErrors?: boolean
}

const MUST_EXIST = '#{{print("property")}}must exist'

/** Prepared schemas of one dialect instance and allErrors setting. */
class Slot {
  readonly ids = new Map<string, PreparedSchema>()
  readonly objects = new WeakMap<object, PreparedSchema>()
  /** Boolean schemas (`acceptBooleanRoot`), which a WeakMap cannot hold. */
  readonly booleans = new Map<boolean, PreparedSchema>()
}

const INSTANCE_SLOTS: Readonly<Record<Instance["name"], number>> = {
  draft4: 0,
  auto: 1,
  "draft2019-09": 2,
  "draft2020-12": 3,
}
const SLOTS = 8

const slotOf = (name: Instance["name"], allErrors: boolean): number => INSTANCE_SLOTS[name] * 2 + (allErrors ? 1 : 0)

/** One schema to prepare: the schema, its instance, the allErrors setting. */
interface Target {
  readonly schema: unknown
  readonly name: Instance["name"]
  readonly allErrors: boolean
}

/**
 * How an object schema met for the first time is prepared (Spectral's `$id` reuse, or Ajv's duplicate-id check); the
 * result is then cached by object, so later checks of the same object skip this.
 */
type Lookup = (
  validator: SchemaValidator,
  slot: Slot,
  target: Target & { readonly schema: JsonObject },
) => PreparedSchema

/** Spectral: a schema with a string `$id` is the one prepared first with that id (`ajv.getSchema($id) ?? compile`). */
const spectralLookup: Lookup = (validator, slot, target) => {
  const id = target.schema["$id"]
  if (typeof id === "string") return slot.ids.get(id) ?? store(slot.ids, id, validator.build(target, null))
  return validator.build(target, null)
}

/**
 * Ajv: another object with a known `$id` (draft-04: `id`) fails its first compile (`_checkUnique`), also when that
 * id is a key or id of `schemas`.
 */
const ajvLookup: Lookup = (validator, slot, target) => {
  const id = target.schema[target.name === "draft4" ? "id" : "$id"]
  const key = typeof id === "string" ? normalizeId(id) : ""
  if (key === "" || key.startsWith("#")) return validator.build(target, null)
  const duplicate = slot.ids.has(key) || validator.knows(key)
  const prepared = validator.build(target, duplicate ? duplicateIssue(key) : null)
  if (!duplicate) slot.ids.set(key, prepared)
  return prepared
}

/** What Ajv's `_checkUnique` throws. */
const duplicateIssue = (key: string): CompileIssue => ({
  missing: false,
  message: `schema with key or id "${key}" already exists`,
})

const store = (ids: Map<string, PreparedSchema>, id: string, prepared: PreparedSchema): PreparedSchema => {
  ids.set(id, prepared)
  return prepared
}

const storeObject = (slot: Slot, schema: object, prepared: PreparedSchema): PreparedSchema => {
  slot.objects.set(schema, prepared)
  return prepared
}

/** A cache of prepared schemas per Ajv instance and allErrors setting, like Spectral's instances per document. */
export class SchemaValidator {
  private readonly core: Core
  private readonly formats: boolean
  private readonly schemas: readonly (readonly [string, unknown])[]
  /** Keys and ids of `schemas` (Ajv's `addSchema` registers both). */
  private readonly knownIds: ReadonlySet<string>
  /** The prepared schemas of each dialect instance and allErrors setting (`slotOf`), by `$id` and by object. */
  private readonly slots: Slot[] = Array.from({ length: SLOTS }, () => new Slot())
  private readonly lookup: Lookup
  /** `core.defaultDialect` and `core.nullableMessage`, read on every check: own fields, one load each. */
  private readonly defaultDialect: string
  private readonly nullableMessage: boolean

  /** A validator playing the role of Spectral's Ajv instances for one document (or of a plain Ajv: `presets.ajv`). */
  constructor(options: SchemaValidatorOptions = {}) {
    this.core = resolveCore(options, SCHEMA_DEFAULTS)
    this.formats = !this.core.ignoreFormats
    this.schemas = Object.entries(options.schemas ?? {})
    this.knownIds = new Set(this.schemas.flatMap(([key, schema]) => knownIdsOf(key, schema)))
    this.lookup = this.core.duplicateIdError ? ajvLookup : spectralLookup
    this.defaultDialect = this.core.defaultDialect
    this.nullableMessage = this.core.nullableMessage
  }

  /**
   * The schema prepared as Spectral's Ajv would compile it, cached by object identity (`$id` schemas by id): `check`
   * and `results` call it; calling it ahead prepares a schema before its first check. The handle is opaque.
   */
  prepare(schema: unknown, options: StandaloneCheck = {}): PreparedSchema {
    const name = instanceOf(resolveDialect(options.dialect, schema, this.defaultDialect))
    const allErrors = options.allErrors ?? false
    const slot = itemAt(this.slots, slotOf(name, allErrors))
    if (isObject(schema))
      return slot.objects.get(schema) ?? storeObject(slot, schema, this.lookup(this, slot, { schema, name, allErrors }))
    if (typeof schema !== "boolean" || !this.core.acceptBooleanRoot)
      return this.build({ schema, name, allErrors }, null)
    let prepared = slot.booleans.get(schema)
    if (prepared === undefined) {
      prepared = this.build({ schema, name, allErrors }, null)
      slot.booleans.set(schema, prepared)
    }
    return prepared
  }

  /** Ajv's outcome for `value`: `null` (valid), the errors, or the compile issue. */
  check(schema: unknown, value: unknown, options: StandaloneCheck = {}): CheckResult {
    const prepared = this.prepare(schema, options)
    const first = prepared.takeFirstIssue()
    if (first !== null) return first
    if (prepared.issue !== null) return prepared.issue
    const outcome = prepared.errors(value, options.allErrors ?? false)
    if (this.nullableMessage && Array.isArray(outcome)) rewriteNullable(schema, outcome)
    return outcome
  }

  /** The results of Spectral's `schema` function for `value` at `path`. */
  results(
    value: unknown,
    path: readonly Segment[],
    options: SchemaFunctionOptions & { readonly schema: unknown },
  ): SchemaResult[] {
    if (value === undefined) return [{ path: [...path], message: MUST_EXIST }]
    const outcome = this.check(options.schema, value, options)
    if (outcome === null || outcome === "skip") return []
    const missingRefs = options.missingRefs ?? this.core.missingRefs
    if (!Array.isArray(outcome)) return issueResults(outcome, path, missingRefs === "ignore")
    options.prepareResults?.(outcome)
    return schemaResults(outcome, path, value)
  }

  /** An id is a key or id of `schemas` (Ajv's `_checkUnique` against added schemas). @internal */
  knows(id: string): boolean {
    return this.knownIds.has(id)
  }

  /** Ajv checks schemas added by key against their `$schema` when they are added. */
  private knownIssue(registry: MetaRegistry, allErrors: boolean): CompileIssue | null {
    for (const [, known] of this.schemas) {
      const meta = registry.find(known)
      if (!("errors" in meta)) return meta
      const errors = meta.errors(known, allErrors)
      if (errors.length > 0) return schemaInvalid(errors)
    }
    return null
  }

  /**
   * The prepared schema; what preparing it throws at the stack's limit is its compile issue, as Ajv's compile throws.
   * `duplicate`: what its first compile throws instead of the meta-schema check (Ajv's `_checkUnique`). @internal
   */
  build(target: Target, duplicate: CompileIssue | null): PreparedSchema {
    try {
      return this.compile(target, duplicate)
    } catch (error) {
      const issue = issueOf(error)
      if (issue === undefined) throw error
      const vocab = this.registry(target.name).instance.vocab
      const compiler = new Compiler(new Resources({}, { idKey: null, cuts: false }), { vocab })
      return PreparedSchema.of(compiler, compiler.trueNode, { always: issue, once: null })
    }
  }

  private registry(name: Instance["name"]): MetaRegistry {
    return metaRegistry(name, this.formats, this.core.isolatedMetaSchemas)
  }

  private compile(target: Target, duplicate: CompileIssue | null): PreparedSchema {
    const { schema, name, allErrors } = target
    const core = this.core
    const registry = this.registry(name)
    const vocab = registry.instance.vocab
    const idKey = vocab === VOCAB_4 ? "id" : "$id"
    const resources = new Resources(schema, { idKey, cuts: core.cycles === "cut" })
    for (const [key, known] of this.schemas) resources.addResource(known, idKey, key)
    resources.parent = registry.resources()
    const compiler = new Compiler(resources, {
      vocab,
      oas2: core.oas2,
      applyRefSiblings: core.refSiblings === "apply",
      unicodeRegExp: core.unicodeRegExp,
      assertFormats: this.formats,
      errorMessages: allErrors && !core.ignoreErrorMessage,
      discriminator: core.discriminator,
      parent: registry,
    })
    const root = compiler.node(schema)
    const before = this.knownIssue(registry, allErrors) ?? beforeIndex(resources, schema, core.acceptBooleanRoot)
    const issues = preparationIssues({ resources, registry, compiler }, target, { before, duplicate }, this.core)
    compiler.programs = replayFor(compiler, root, vocab, !compiler.applyRefSiblings)
    const prepared = PreparedSchema.of(compiler, root, issues)
    prepared.replay(compiler.programs)
    prepared.tune(core)
    return prepared
  }
}

/** The ids Ajv's `addSchema(schema, key)` registers: the key and the schema's own `$id`/`id`. */
const knownIdsOf = (key: string, schema: unknown): string[] => {
  const id = isObject(schema) ? (schema["$id"] ?? schema["id"]) : undefined
  return typeof id === "string" ? [normalizeId(key), normalizeId(id)] : [normalizeId(key)]
}

interface Setup {
  readonly resources: Resources
  readonly registry: MetaRegistry
  readonly compiler: Compiler
}

/**
 * What a compile reports before validating: `always` on every check (indexing errors, and the meta-schema check with
 * `metaValidation: "every"`), `once` on the first (the meta-schema check with `first`, a duplicate id).
 */
const preparationIssues = (
  setup: Setup,
  target: Target,
  { before, duplicate }: { readonly before: CompileIssue | null; readonly duplicate: CompileIssue | null },
  core: Core,
): { readonly always: CompileIssue | null; readonly once: CompileIssue | null } => {
  if (duplicate !== null) return { always: null, once: duplicate }
  if (before !== null || core.metaValidation === "off") return { always: before, once: null }
  const meta = metaIssue(setup, target.schema, target.allErrors)
  return core.metaValidation === "every" ? { always: meta, once: null } : { always: null, once: meta }
}

/** Spectral caches compiled schemas in a WeakMap, which rejects a boolean schema. */
const WEAK_MAP_KEY: CompileIssue = { missing: false, message: "Invalid value used as weak map key" }

/** What Ajv's `_addSchema` throws for a schema that is neither an object nor a boolean. */
const NOT_A_SCHEMA: CompileIssue = { missing: false, message: "schema must be object or boolean" }

/** A meta-schema the validator knows besides the instance's (`$schema` naming an added schema). */
const customMeta = (setup: Setup, schema: JsonObject): MetaValidator | CompileIssue | null => {
  const declared = schema["$schema"]
  const found = typeof declared === "string" ? setup.resources.lookup(normalizeId(resolveUri("", declared))) : undefined
  if (found === undefined) return null
  const meta = new MetaValidator(setup.compiler, found[0])
  return compileIssue(setup.compiler, meta.root) ?? meta
}

/**
 * What every compile throws: Spectral's WeakMap rejects a schema that is not an object (Ajv with `acceptBooleanRoot`:
 * one that is neither an object nor a boolean); `getSchemaRefs` indexing errors.
 */
const beforeIndex = (resources: Resources, schema: unknown, acceptBoolean: boolean): CompileIssue | null => {
  if (!isObject(schema)) {
    if (!acceptBoolean) return WEAK_MAP_KEY
    if (typeof schema !== "boolean") return NOT_A_SCHEMA
  }
  const indexed = resources.issues[0]
  return indexed === undefined ? null : { missing: false, message: indexed }
}

/** Ajv's meta-schema check (`validateSchema`) of an object schema (Ajv's `validateSchema` accepts a boolean one). */
const metaIssue = (setup: Setup, schema: unknown, allErrors: boolean): CompileIssue | null => {
  if (typeof schema === "boolean") return null
  const found = setup.registry.find(schema)
  const custom = "errors" in found || !isObject(schema) ? null : customMeta(setup, schema)
  const meta = custom ?? found
  if (!("errors" in meta)) return meta
  const errors = meta.errors(schema, allErrors)
  return errors.length > 0 ? schemaInvalid(errors) : null
}

/** A compile issue as Spectral reports it: the message, or nothing for a missing reference on a resolved rule. */
export const issueResults = (issue: CompileIssue, path: readonly Segment[], resolved: boolean): SchemaResult[] =>
  issue.missing && resolved ? [] : [{ message: issue.message, path: [...path] }]

export type { AjvError }
