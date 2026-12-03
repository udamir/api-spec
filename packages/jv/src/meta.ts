// Meta-schema validation, as Ajv performs it before every compile (`validateSchema`): the meta-schema named by
// `$schema` (or the instance's default) validates the schema; Spectral reports a failure as "schema is invalid:
// data/... must ...". Verdicts are memoized per raw schema object, so the schemas of a document are checked once in
// total; the exact errors are computed only for invalid schemas.

import { isObject, itemAt } from "@fast-lint/core"
import { Compiler, type ParentSource } from "./compiler.ts"
import { INSTANCES, type Instance, type MetaSchema } from "./meta-schemas.ts"
import type { SNode } from "./node.ts"
import { Resources } from "./resources.ts"
import { State } from "./state.ts"
import type { AjvError, CompileIssue } from "./types.ts"
import { normalizeId, resolveUri } from "./uri.ts"
import { validate } from "./validate.ts"

const ALIAS = "http://json-schema.org/schema"

/** Ajv's `errorsText` for the "schema is invalid" message. */
export const schemaInvalid = (errors: readonly AjvError[]): CompileIssue => ({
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

  /** Ajv's meta-schema errors for a schema (empty when valid). */
  errors(schema: unknown, allErrors: boolean): AjvError[] {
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

/** The meta-schemas of one of Spectral's Ajv instances, prepared on first use. */
export class MetaRegistry implements ParentSource {
  readonly instance: Instance
  private readonly byId = new Map<string, MetaSchema>()
  private readonly validators = new Map<MetaSchema, MetaValidator>()
  private readonly byRaw = new Map<unknown, MetaValidator>()
  private allResources: Resources | null = null
  private readonly compilers = new Map<boolean, Compiler>()

  constructor(instance: Instance) {
    this.instance = instance
    for (const meta of instance.metas) {
      const id = isObject(meta.schema) ? meta.schema[meta.idKey] : undefined
      if (typeof id === "string") this.byId.set(normalizeId(resolveUri("", id)), meta)
    }
  }

  /** The validator for a schema's `$schema`, or what Ajv throws when it has no such meta-schema. */
  find(schema: unknown): MetaValidator | CompileIssue {
    const declared = isObject(schema) ? schema["$schema"] : undefined
    if (declared !== undefined && typeof declared !== "string")
      return { missing: false, message: "$schema must be a string" }
    const key = declared === undefined || declared === "" ? this.instance.defaultMeta : declared
    const id = normalizeId(resolveUri("", key))
    const meta = this.byId.get(id === ALIAS ? this.instance.defaultMeta : id)
    if (meta !== undefined) return this.validator(meta)
    return this.subschema(id) ?? { missing: false, message: `no schema with key or ref "${key}"` }
  }

  /** A `$schema` pointing into a meta-schema (`…/schema#/definitions/x`): Ajv validates with that subschema. */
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

  /** A node of a meta-schema tree, compiled as Ajv compiles that meta-schema (formats per meta-schema). */
  node(raw: unknown): SNode {
    return this.nodeCompiler(raw).node(raw)
  }

  private nodeCompiler(raw: unknown): Compiler {
    const family = isObject(raw) ? this.resources().familyOf(raw) : undefined
    const meta = this.instance.metas.find((m) => m.schema === family)
    return this.compiler(meta?.formats ?? false)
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
      validator = new MetaValidator(this.compiler(meta.formats), meta.schema)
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

/** The meta-schema registry of an instance (`draft4`, `auto`, `draft2019-09`, `draft2020-12`). */
export const metaRegistry = (name: Instance["name"]): MetaRegistry => {
  let registry = registries.get(name)
  if (registry === undefined) {
    registry = new MetaRegistry(INSTANCES.find((i) => i.name === name) ?? itemAt(INSTANCES, 1))
    registries.set(name, registry)
  }
  return registry
}
