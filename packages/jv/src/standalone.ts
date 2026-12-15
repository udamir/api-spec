// Standalone validation that reproduces the behaviour of Spectral's `schema` function: the dialect from the option or
// `$schema`, one of Spectral's Ajv instances per dialect and allErrors setting, schemas prepared once and cached by
// object identity (or by `$id`, as `ajv.getSchema($id)` does), then Ajv's errors, compile errors or Spectral's
// results.

import { isObject, itemAt, type JsonObject, type Segment } from "./base.ts"
import { Compiler } from "./compiler.ts"
import { instanceOf, resolveDialect } from "./dialect.ts"
import { compileIssue } from "./compile-issue.ts"
import { replayFor } from "./replay.ts"
import { MetaValidator, metaRegistry, schemaInvalid, type MetaRegistry } from "./meta.ts"
import { normalizeId, resolveUri } from "./uri.ts"
import type { Instance } from "./meta-schemas.ts"
import { PreparedSchema } from "./prepared.ts"
import { Resources } from "./resources.ts"
import { schemaResults } from "./spectral-results.ts"
import type { AjvError, CheckResult, CompileIssue, DialectName, SchemaFunctionOptions, SchemaResult } from "./types.ts"
import { VOCAB_4 } from "./constants.ts"
import { issueOf } from "./overflow.ts"

/** Options of a `SchemaValidator` (the Ajv instance options Spectral's functions differ in). */
export interface SchemaValidatorOptions {
  /** Ajv's `unicodeRegExp`: Spectral's `schema` function turns it off; a plain Ajv (asyncApiPayloadValidation) has it on. */
  readonly unicodeRegExp?: boolean
  /** Schemas Ajv knows by key or URI (`ajv.addSchema(schema, key)`), for references from the validated schemas. */
  readonly schemas?: Readonly<Record<string, unknown>>
  /** The `format` keyword and ajv-formats' `format*imum` are not checked, as Ajv's `validateFormats: false` (default false). */
  readonly ignoreFormats?: boolean
}

/** Options of one standalone check. */
export interface StandaloneCheck {
  /** The dialect (Spectral's `schema` function option); `auto` or none: from `$schema`, else draft 7. */
  readonly dialect?: DialectName
  /** Ajv's `allErrors`: every error instead of the first. */
  readonly allErrors?: boolean
}

const MUST_EXIST = '#{{print("property")}}must exist'

/** Prepared schemas of one dialect instance and allErrors setting. */
class Slot {
  readonly ids = new Map<string, PreparedSchema>()
  readonly objects = new WeakMap<object, PreparedSchema>()
}

const INSTANCE_SLOTS: Readonly<Record<Instance["name"], number>> = {
  draft4: 0,
  auto: 1,
  "draft2019-09": 2,
  "draft2020-12": 3,
}
const SLOTS = 8

const slotOf = (name: Instance["name"], allErrors: boolean): number => INSTANCE_SLOTS[name] * 2 + (allErrors ? 1 : 0)

/** A cache of prepared schemas per Ajv instance and allErrors setting, like Spectral's instances per document. */
export class SchemaValidator {
  private readonly unicodeRegExp: boolean
  private readonly formats: boolean
  private readonly schemas: readonly (readonly [string, unknown])[]
  /** The prepared schemas of each dialect instance and allErrors setting (`slotOf`), by `$id` and by object. */
  private readonly slots: Slot[] = Array.from({ length: SLOTS }, () => new Slot())

  /** A validator playing the role of Spectral's Ajv instances for one document. */
  constructor(options: SchemaValidatorOptions = {}) {
    this.unicodeRegExp = options.unicodeRegExp ?? false
    this.formats = !(options.ignoreFormats ?? false)
    this.schemas = Object.entries(options.schemas ?? {})
  }

  /**
   * The schema prepared as Spectral's Ajv would compile it, cached by object identity (`$id` schemas by id): `check`
   * and `results` call it; calling it ahead prepares a schema before its first check. The handle is opaque.
   */
  prepare(schema: unknown, options: StandaloneCheck = {}): PreparedSchema {
    const name = instanceOf(resolveDialect(options.dialect, schema))
    const allErrors = options.allErrors ?? false
    const { ids, objects } = itemAt(this.slots, slotOf(name, allErrors))
    const id = isObject(schema) ? schema["$id"] : undefined
    if (typeof id === "string") return ids.get(id) ?? this.store(ids, id, this.build(schema, name, allErrors))
    if (!isObject(schema)) return this.build(schema, name, allErrors)
    let prepared = objects.get(schema)
    if (prepared === undefined) {
      prepared = this.build(schema, name, allErrors)
      objects.set(schema, prepared)
    }
    return prepared
  }

  /** Ajv's outcome for `value`: `null` (valid), the errors, or the compile issue. */
  check(schema: unknown, value: unknown, options: StandaloneCheck = {}): CheckResult {
    const prepared = this.prepare(schema, options)
    const first = prepared.takeFirstIssue()
    if (first !== null) return first
    if (prepared.issue !== null) return prepared.issue
    return prepared.errors(value, options.allErrors ?? false)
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
    if (!Array.isArray(outcome)) return issueResults(outcome, path, options.resolved ?? false)
    options.prepareResults?.(outcome)
    return schemaResults(outcome, path, value)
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

  private store(ids: Map<string, PreparedSchema>, id: string, prepared: PreparedSchema): PreparedSchema {
    ids.set(id, prepared)
    return prepared
  }

  /** The prepared schema; what preparing it throws at the stack's limit is its compile issue, as Ajv's compile throws. */
  private build(schema: unknown, name: Instance["name"], allErrors: boolean): PreparedSchema {
    try {
      return this.compile(schema, name, allErrors)
    } catch (error) {
      const issue = issueOf(error)
      if (issue === undefined) throw error
      const vocab = metaRegistry(name, this.formats).instance.vocab
      const compiler = new Compiler(new Resources({}, { idKey: null, cuts: false }), { vocab })
      return PreparedSchema.of(compiler, compiler.trueNode, { always: issue, once: null })
    }
  }

  private compile(schema: unknown, name: Instance["name"], allErrors: boolean): PreparedSchema {
    const registry = metaRegistry(name, this.formats)
    const vocab = registry.instance.vocab
    const idKey = vocab === VOCAB_4 ? "id" : "$id"
    const resources = new Resources(schema, { idKey, cuts: false })
    for (const [key, known] of this.schemas) resources.addResource(known, idKey, key)
    resources.parent = registry.resources()
    const compiler = new Compiler(resources, {
      vocab,
      applyRefSiblings: true,
      unicodeRegExp: this.unicodeRegExp,
      assertFormats: this.formats,
      errorMessages: allErrors,
      parent: registry,
    })
    const root = compiler.node(schema)
    const always = this.knownIssue(registry, allErrors) ?? beforeIndex(resources, schema)
    const once =
      always === null && isObject(schema) ? metaIssue({ resources, registry, compiler }, schema, allErrors) : null
    compiler.programs = replayFor(compiler, root, vocab)
    const prepared = PreparedSchema.of(compiler, root, { always, once })
    prepared.replay(compiler.programs)
    return prepared
  }
}

interface Setup {
  readonly resources: Resources
  readonly registry: MetaRegistry
  readonly compiler: Compiler
}

/** Spectral caches compiled schemas in a WeakMap, which rejects a boolean schema. */
const WEAK_MAP_KEY: CompileIssue = { missing: false, message: "Invalid value used as weak map key" }

/** A meta-schema the validator knows besides the instance's (`$schema` naming an added schema). */
const customMeta = (setup: Setup, schema: JsonObject): MetaValidator | CompileIssue | null => {
  const declared = schema["$schema"]
  const found = typeof declared === "string" ? setup.resources.lookup(normalizeId(resolveUri("", declared))) : undefined
  if (found === undefined) return null
  const meta = new MetaValidator(setup.compiler, found[0])
  return compileIssue(setup.compiler, meta.root) ?? meta
}

/** What every compile throws: Spectral's WeakMap rejects a boolean schema; `getSchemaRefs` indexing errors. */
const beforeIndex = (resources: Resources, schema: unknown): CompileIssue | null => {
  if (!isObject(schema)) return WEAK_MAP_KEY
  const indexed = resources.issues[0]
  return indexed === undefined ? null : { missing: false, message: indexed }
}

/** Ajv's meta-schema check (`validateSchema`), which only the first compile of a schema object runs. */
const metaIssue = (setup: Setup, schema: JsonObject, allErrors: boolean): CompileIssue | null => {
  const found = setup.registry.find(schema)
  const meta = "errors" in found ? found : (customMeta(setup, schema) ?? found)
  if (!("errors" in meta)) return meta
  const errors = meta.errors(schema, allErrors)
  return errors.length > 0 ? schemaInvalid(errors) : null
}

/** A compile issue as Spectral reports it: the message, or nothing for a missing reference on a resolved rule. */
export const issueResults = (issue: CompileIssue, path: readonly Segment[], resolved: boolean): SchemaResult[] =>
  issue.missing && resolved ? [] : [{ message: issue.message, path: [...path] }]

export type { AjvError }
