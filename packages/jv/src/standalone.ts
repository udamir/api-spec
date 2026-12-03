// Standalone validation with the semantics of Spectral's `schema` function: the dialect from the option or
// `$schema`, one of Spectral's Ajv instances per dialect and allErrors setting, schemas prepared once and cached by
// object identity (or by `$id`, as `ajv.getSchema($id)` does), then Ajv's errors, compile errors or Spectral's
// results.

import { isObject, type JsonObject, type Segment } from "@fast-lint/core"
import { Compiler } from "./compiler.ts"
import { instanceOf, resolveDialect } from "./dialect.ts"
import { fallbackErrors, fallbackLoaded } from "./fallback.ts"
import { compileIssue } from "./compile-issue.ts"
import { declinedKeyword, replayedProperties, someNode } from "./decline.ts"
import { replayPrograms, type PropsProgram } from "./eval-props.ts"
import type { SNode } from "./node.ts"
import { MetaValidator, metaRegistry, schemaInvalid, type MetaRegistry } from "./meta.ts"
import { normalizeId, resolveUri } from "./uri.ts"
import type { Instance } from "./meta-schemas.ts"
import { PreparedSchema } from "./prepared.ts"
import { Resources } from "./resources.ts"
import { schemaResults } from "./spectral-results.ts"
import type { AjvError, CheckResult, CompileIssue, DialectName, SchemaFunctionOptions, SchemaResult } from "./types.ts"
import { VOCAB_2019, VOCAB_4, type Vocab } from "./constants.ts"

export interface SchemaValidatorOptions {
  /** Ajv's `unicodeRegExp`: Spectral's `schema` function turns it off; a plain Ajv (asyncApiPayloadValidation) has it on. */
  readonly unicodeRegExp?: boolean
  /** Schemas Ajv knows by key or URI (`ajv.addSchema(schema, key)`), for references from the validated schemas. */
  readonly schemas?: Readonly<Record<string, unknown>>
}

/** Options of one standalone check. */
export interface StandaloneCheck {
  readonly dialect?: DialectName
  readonly allErrors?: boolean
}

const MUST_EXIST = '#{{print("property")}}must exist'

/** A cache of prepared schemas per Ajv instance and allErrors setting, like Spectral's instances per document. */
export class SchemaValidator {
  private readonly unicodeRegExp: boolean
  private readonly schemas: readonly (readonly [string, unknown])[]
  private readonly byObject = new Map<string, WeakMap<object, PreparedSchema>>()
  private readonly byId = new Map<string, Map<string, PreparedSchema>>()

  constructor(options: SchemaValidatorOptions = {}) {
    this.unicodeRegExp = options.unicodeRegExp ?? false
    this.schemas = Object.entries(options.schemas ?? {})
  }

  /** The schema prepared as Spectral's Ajv would compile it (`$id` schemas are reused by id). */
  prepare(schema: unknown, options: StandaloneCheck = {}): PreparedSchema {
    const name = instanceOf(resolveDialect(options.dialect, schema))
    const allErrors = options.allErrors ?? false
    const key = `${name}:${allErrors}`
    const id = isObject(schema) ? schema["$id"] : undefined
    const ids = this.byId.get(key) ?? new Map<string, PreparedSchema>()
    this.byId.set(key, ids)
    if (typeof id === "string") return ids.get(id) ?? this.store(ids, id, this.build(schema, name, allErrors))
    const objects = this.byObject.get(key) ?? new WeakMap<object, PreparedSchema>()
    this.byObject.set(key, objects)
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
    const allErrors = options.allErrors ?? false
    if (prepared.declined !== null) return fallbackErrors(prepared, value, allErrors)
    return prepared.errors(value, allErrors)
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

  /** True when some prepared schema needs the Ajv fallback and it is not loaded yet. */
  needsFallback(schema: unknown, options: StandaloneCheck = {}): boolean {
    return this.prepare(schema, options).declined !== null && !fallbackLoaded()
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

  private build(schema: unknown, name: Instance["name"], allErrors: boolean): PreparedSchema {
    const registry = metaRegistry(name)
    const vocab = registry.instance.vocab
    const idKey = vocab === VOCAB_4 ? "id" : "$id"
    const resources = new Resources(schema, { idKey, cuts: false })
    for (const [key, known] of this.schemas) resources.addResource(known, idKey, key)
    resources.parent = registry.resources()
    const compiler = new Compiler(resources, {
      vocab,
      applyRefSiblings: true,
      unicodeRegExp: this.unicodeRegExp,
      errorMessages: allErrors,
      parent: registry,
    })
    const root = compiler.node(schema)
    const always = this.knownIssue(registry, allErrors) ?? beforeIndex(resources, schema)
    const once =
      always === null && isObject(schema) ? metaIssue({ resources, registry, compiler }, schema, allErrors) : null
    let declined = declinedKeyword(compiler, root, allErrors, vocab >= VOCAB_2019)
    const programs = declined === null ? replayed(compiler, root, vocab) : null
    if (programs === DECLINED) declined = "unevaluatedProperties"
    compiler.programs = programs === DECLINED ? null : programs
    const prepared = new PreparedSchema(compiler, root, { always, once }, declined)
    prepared.replay(compiler.programs)
    prepared.instance = name
    prepared.owner = this
    prepared.known = this.schemas
    return prepared
  }
}

const DECLINED = "declined"

/**
 * Ajv 2019-09/2020-12 track evaluated properties in every schema. They are replayed (eval-props.ts) when an
 * `unevaluatedProperties` reads properties merged at run time, or when `patternProperties` marks keys in a variable
 * an earlier keyword declared, which Ajv's code may leave undefined and then throws on.
 */
const replayed = (
  compiler: Compiler,
  root: SNode,
  vocab: Vocab,
): ReadonlyMap<SNode, PropsProgram> | typeof DECLINED | null => {
  if (vocab < VOCAB_2019) return null
  const dynamic = someNode(compiler, root, (node) => replayedProperties(compiler, node))
  if (!dynamic && !someNode(compiler, root, (node) => (node.obj?.patternNodes.length ?? 0) > 0)) return null
  const programs = replayPrograms(compiler, root, vocab)
  if (programs === null) return dynamic ? DECLINED : null
  return dynamic || [...programs.values()].some(inheritsPatternSlot) ? programs : null
}

const inheritsPatternSlot = (prog: PropsProgram): boolean => prog.patternSlot !== null && prog.pattern.length === 0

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
