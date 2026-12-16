// Meta-schema validation, run before a schema compiles: the meta-schema named by `$schema` (or the instance's
// default) validates the schema; a failure is reported as "schema is invalid: data/... must ...". Verdicts are
// memoized per raw schema object, so the schemas of a document are checked once in total; the exact errors are
// computed only for invalid schemas.

import { isObject, itemAt } from "../core/base.ts"
import { Compiler, type ParentSource } from "./compiler.ts"
import { INSTANCES, type Instance, type MetaSchema } from "./meta-schemas.ts"
import type { SNode } from "./node.ts"
import { Resources } from "./resources.ts"
import { State } from "../runtime/state.ts"
import type { ValidationError, CompileIssue } from "../core/types.ts"
import { normalizeId, resolveUri } from "./uri.ts"
import { validate } from "../runtime/validate.ts"

const ALIAS = "http://json-schema.org/schema"
const DRAFT_04 = "http://json-schema.org/draft-04/schema"

/** The draft-04 meta-schema or a part of it (`…/draft-04/schema#/definitions/x`). */
const isDraft04 = (id: string): boolean => id === DRAFT_04 || id.startsWith(`${DRAFT_04}#`)

/** The "schema is invalid" message: every error as `data<instancePath> <message>`, joined by `, `. */
export const schemaInvalid = (errors: readonly ValidationError[]): CompileIssue => ({
  missing: false,
  message: `schema is invalid: ${errors.map((e) => `data${e.instancePath} ${e.message}`).join(", ")}`,
})

/** One meta-schema, prepared for validating schemas. */
export class MetaValidator {
  readonly root: SNode
  private readonly st: State
  private readonly verdicts = new WeakMap<object, boolean>()
  constructor(compiler: Compiler, schema: unknown) {
    this.root = compiler.node(schema)
    this.st = new State(compiler)
    this.st.refPaths = true
  }

  /** Meta-validity of a schema, memoized per object. */
  valid(schema: unknown): boolean {
    if (!isObject(schema)) return this.check(schema)
    let valid = this.verdicts.get(schema)
    if (valid === undefined) {
      valid = this.check(schema)
      this.verdicts.set(schema, valid)
    }
    return valid
  }

  /** The meta-schema errors for a schema (empty when valid). */
  errors(schema: unknown, allErrors: boolean): ValidationError[] {
    const st = this.st
    st.reset(allErrors, this.root)
    if (validate(this.root, schema, st)) return []
    st.startErrors(this.root)
    validate(this.root, schema, st)
    return st.errors
  }

  private check(schema: unknown): boolean {
    this.st.reset(false, this.root)
    return validate(this.root, schema, this.st)
  }
}

/** Bound of the `$schema` id memo of a registry (cleared when full). */
const MAX_IDS = 256

/** The meta-schemas of one validator instance (a vocabulary), prepared on first use. */
export class MetaRegistry implements ParentSource {
  readonly instance: Instance
  private readonly byId = new Map<string, MetaSchema>()
  /** The normalized id of each `$schema` value seen (a schema's check looks it up instead of parsing the URI). */
  private readonly ids = new Map<string, string>()
  private readonly validators = new Map<MetaSchema, MetaValidator>()
  private readonly byRaw = new Map<unknown, MetaValidator>()
  private allResources: Resources | null = null
  private readonly compilers = new Map<boolean, Compiler>()
  /** Format checks while validating schemas: off, no meta-schema checks formats (draft-06 otherwise does). */
  private readonly formats: boolean
  /** The instance knows its own meta-schema only: no draft-06, no draft-04 redirect. */
  private readonly isolated: boolean

  constructor(instance: Instance, formats = true, isolated = false) {
    // The draft-07 instance adds draft-06 (`metas[1]`); the other instances hold their own vocabularies only
    this.instance = isolated && instance.name === "auto" ? { ...instance, metas: instance.metas.slice(0, 1) } : instance
    this.formats = formats
    this.isolated = isolated
    for (const meta of this.instance.metas) {
      const id = isObject(meta.schema) ? meta.schema[meta.idKey] : undefined
      if (typeof id === "string") this.byId.set(normalizeId(resolveUri("", id)), meta)
    }
  }

  /**
   * The validator for a schema's `$schema`, or the compile issue when there is no such meta-schema. The default
   * instance checks a schema declaring draft-04 (or a part of it) with the draft4 instance's standard draft-04
   * meta-schema.
   */
  find(schema: unknown): MetaValidator | CompileIssue {
    const declared = isObject(schema) ? schema["$schema"] : undefined
    if (declared !== undefined && typeof declared !== "string")
      return { missing: false, message: "$schema must be a string" }
    const key = declared === undefined || declared === "" ? this.instance.defaultMeta : declared
    const id = this.idOf(key)
    const meta = this.byId.get(id === ALIAS ? this.instance.defaultMeta : id)
    if (meta !== undefined) return this.validator(meta)
    return (
      this.draft04(id, schema) ??
      this.subschema(id) ?? { missing: false, message: `no schema with key or ref "${key}"` }
    )
  }

  private idOf(key: string): string {
    let id = this.ids.get(key)
    if (id === undefined) {
      id = normalizeId(resolveUri("", key))
      if (this.ids.size >= MAX_IDS) this.ids.clear()
      this.ids.set(key, id)
    }
    return id
  }

  /** In the default instance, a `$schema` naming draft-04: the draft4 instance's standard meta-schema checks it. */
  private draft04(id: string, schema: unknown): MetaValidator | CompileIssue | null {
    if (this.isolated || this.instance.name !== "auto" || !isDraft04(id)) return null
    return metaRegistry("draft4", this.formats).find(schema)
  }

  /** A `$schema` pointing into a meta-schema (`…/schema#/definitions/x`): that subschema validates. */
  private subschema(uri: string): MetaValidator | null {
    const found = this.resources().lookup(uri)
    if (found === undefined) return null
    let validator = this.byRaw.get(found[0])
    if (validator === undefined) {
      validator = new MetaValidator(this.nodeCompiler(found[0]), found[0])
      this.byRaw.set(found[0], validator)
    }
    return validator
  }

  /** A node of a meta-schema tree, compiled as that meta-schema is compiled (format checks per meta-schema). */
  node(raw: unknown): SNode {
    return this.nodeCompiler(raw).node(raw)
  }

  private nodeCompiler(raw: unknown): Compiler {
    const family = isObject(raw) ? this.resources().familyOf(raw) : undefined
    const meta = this.instance.metas.find((m) => m.schema === family)
    return this.compiler((meta?.formats ?? false) && this.formats)
  }

  /** The instance's meta-schemas as resources (the parent of standalone schemas' resources). */
  resources(): Resources {
    if (this.allResources === null) {
      const [first, ...rest] = this.instance.metas
      const resources = new Resources(first?.schema, { idKey: first?.idKey ?? "$id", cuts: false })
      for (const meta of rest) resources.addResource(meta.schema, meta.idKey)
      this.allResources = resources
    }
    return this.allResources
  }

  private validator(meta: MetaSchema): MetaValidator {
    let validator = this.validators.get(meta)
    if (validator === undefined) {
      validator = new MetaValidator(this.compiler(meta.formats && this.formats), meta.schema)
      this.validators.set(meta, validator)
    }
    return validator
  }

  private compiler(formats: boolean): Compiler {
    let compiler = this.compilers.get(formats)
    if (compiler === undefined) {
      const options = { vocab: this.instance.vocab, applyRefSiblings: true, assertFormats: formats }
      compiler = new Compiler(this.resources(), options)
      this.compilers.set(formats, compiler)
    }
    return compiler
  }
}

const registries = new Map<string, MetaRegistry>()

/**
 * The meta-schema registry of an instance (`draft4`, `auto`, `draft2019-09`, `draft2020-12`), for one setting of
 * format checks (`formats`: true unless the validator's `ignoreFormats`); `isolated`: the instance knows its
 * own meta-schema only (`isolatedMetaSchemas`).
 */
export const metaRegistry = (name: Instance["name"], formats = true, isolated = false): MetaRegistry => {
  const key = `${name}:${formats}:${isolated}`
  let registry = registries.get(key)
  if (registry === undefined) {
    const instance = INSTANCES.find((i) => i.name === name) ?? itemAt(INSTANCES, 1)
    registry = new MetaRegistry(instance, formats, isolated)
    registries.set(key, registry)
  }
  return registry
}
