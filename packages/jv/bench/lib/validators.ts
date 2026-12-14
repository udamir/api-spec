// The four benchmark subjects: jv's `SchemaValidator` and `DocumentValidator`, and Ajv used the same two ways. Every
// subject validates with all errors, formats on (ajv-formats for Ajv), one validator instance per document (as
// Spectral keeps one Ajv per document), the document's dialect (Ajv: ajv-draft-04 for draft 4, Ajv2020 for 2020-12;
// `strict: false`, as Spectral). The tool module is imported only by the subject that uses it.
//
// - `schema`: each standalone schema (no `$ref` below it) passed by object on every call: `validator.check(schema,
//   value)` against `ajv.validate(schema, value)` (both cache the compiled schema by object identity).
// - `document`: every schema addressed by JSON pointer in its raw document, `$ref` followed: `doc.nodeAt(pointer)`
//   then `doc.check(node, value)` against `ajv.addSchema(document)` then `ajv.getSchema("doc#<pointer>")`; the node
//   or compiled function is resolved on the first pass and reused on the next ones.

import { createRequire } from "node:module"
import type { Check, Dialect, Workload } from "./corpus.ts"

export type Tool = "jv" | "ajv"
export type Api = "schema" | "document"

export interface Outcomes {
  valid: number
  invalid: number
  /** A schema the tool cannot compile (or jv's `skip` for a missing reference). */
  issues: number
}

export interface Compiled {
  schemas: number
  issues: number | null
}

/** One subject prepared for a workload: a pass validates every check and counts the outcomes. */
export interface Subject {
  /**
   * Compiles every schema of the workload without validating; returns the schemas compiled and the ones that do not
   * compile (`null`: jv reports compile issues on the first check, not when preparing).
   */
  compile(): Compiled
  pass(): Outcomes
}

const require = createRequire(import.meta.url)

const fragment = (pointer: string): string =>
  pointer
    .split("/")
    .map((token) => encodeURIComponent(token))
    .join("/")

const tally = (): Outcomes => ({ valid: 0, invalid: 0, issues: 0 })

const checksOf = (workload: Workload, api: Api): readonly Check[] =>
  api === "schema" ? workload.checks.filter((check) => check.standalone) : workload.checks

// ---------------------------------------------------------------------------------------------------------- jv

type JvModule = typeof import("@api-spec/jv")

const jvSchema = (jv: JvModule, workloads: readonly Workload[]): Subject => {
  const validators = workloads.map((w) => ({ w, v: new jv.SchemaValidator(), checks: checksOf(w, "schema") }))
  return {
    compile: () => {
      let schemas = 0
      for (const { w, v, checks } of validators)
        for (const check of checks) {
          v.prepare(check.schema, { dialect: w.dialect, allErrors: true })
          schemas++
        }
      return { schemas, issues: null }
    },
    pass: () => {
      const out = tally()
      for (const { w, v, checks } of validators)
        for (const check of checks) {
          const result = v.check(check.schema, check.value, { dialect: w.dialect, allErrors: true })
          if (result === null) out.valid++
          else if (Array.isArray(result)) out.invalid++
          else out.issues++
        }
      return out
    },
  }
}

const jvDocument = (jv: JvModule, workloads: readonly Workload[]): Subject => {
  type Node = NonNullable<ReturnType<InstanceType<JvModule["DocumentValidator"]>["nodeAt"]>>
  const docs = workloads.map((w) => ({
    w,
    v: undefined as InstanceType<JvModule["DocumentValidator"]> | undefined,
    nodes: [] as (Node | undefined)[],
  }))
  const resolve = (): number => {
    let schemas = 0
    for (const doc of docs) {
      if (doc.v !== undefined) continue
      const v = new jv.DocumentValidator(doc.w.document, { dialect: doc.w.dialect })
      doc.v = v
      doc.nodes = doc.w.checks.map((check) => v.nodeAt(check.pointer))
      schemas += doc.nodes.length
    }
    return schemas
  }
  return {
    compile: () => ({ schemas: resolve(), issues: null }),
    pass: () => {
      resolve()
      const out = tally()
      for (const doc of docs) {
        const v = doc.v
        if (v === undefined) continue
        doc.w.checks.forEach((check, index) => {
          const node = doc.nodes[index]
          if (node === undefined) {
            out.issues++
            return
          }
          const result = v.check(node, check.value, { allErrors: true })
          if (result === null) out.valid++
          else if (Array.isArray(result)) out.invalid++
          else out.issues++
        })
      }
      return out
    },
  }
}

// --------------------------------------------------------------------------------------------------------- Ajv

type Validate = ((value: unknown) => boolean) & { errors?: unknown }

interface Ajv {
  compile(schema: object): Validate
  validate(schema: object, value: unknown): boolean
  addSchema(schema: object, key: string, meta?: boolean, validateSchema?: boolean): Ajv
  getSchema(key: string): Validate | undefined
}

type AjvClass = new (options: Record<string, unknown>) => Ajv

interface AjvModules {
  readonly draft4: AjvClass
  readonly draft2020: AjvClass
  readonly formats: (ajv: Ajv) => void
}

const loadAjv = (): AjvModules => ({
  draft4: (require("ajv-draft-04") as { default: AjvClass }).default,
  draft2020: (require("ajv/dist/2020") as { default: AjvClass }).default,
  formats: (require("ajv-formats") as { default: (ajv: Ajv) => void }).default,
})

const AJV_OPTIONS = { allErrors: true, strict: false, logger: false }

const newAjv = (modules: AjvModules, dialect: Dialect): Ajv => {
  const ajv = new (dialect === "draft4" ? modules.draft4 : modules.draft2020)(AJV_OPTIONS)
  modules.formats(ajv)
  return ajv
}

const ajvSchema = (modules: AjvModules, workloads: readonly Workload[]): Subject => {
  const docs = workloads.map((w) => ({ ajv: newAjv(modules, w.dialect), checks: checksOf(w, "schema") }))
  // a schema Ajv cannot compile throws on every call: it is remembered and counted once per check, as jv's issue
  const broken = new WeakSet<object>()
  return {
    compile: () => {
      let schemas = 0
      let issues = 0
      for (const { ajv, checks } of docs)
        for (const check of checks) {
          schemas++
          try {
            ajv.compile(check.schema)
          } catch {
            broken.add(check.schema)
            issues++
          }
        }
      return { schemas, issues }
    },
    pass: () => {
      const out = tally()
      for (const { ajv, checks } of docs)
        for (const check of checks) {
          if (broken.has(check.schema)) {
            out.issues++
            continue
          }
          try {
            if (ajv.validate(check.schema, check.value)) out.valid++
            else out.invalid++
          } catch {
            broken.add(check.schema)
            out.issues++
          }
        }
      return out
    },
  }
}

// Ajv's `addSchema` registers every `id`/`$id` it finds with json-schema-traverse's `allKeys`, also inside example
// values, where ids collide ("reference ... resolves to more than one schema"). Ajv gets a copy of the document
// without the annotations `example`, `examples`, `x-example` and `x-examples` (made before any timing; validation does
// not read them), except where they name a property or a schema.
const ANNOTATIONS = new Set(["example", "examples", "x-example", "x-examples"])
const MAPS = new Set(["properties", "patternProperties", "definitions", "$defs", "schemas", "dependentSchemas"])

const withoutAnnotations = (value: unknown, map = false): unknown => {
  if (Array.isArray(value)) return value.map((item) => withoutAnnotations(item))
  if (typeof value !== "object" || value === null) return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (!map && ANNOTATIONS.has(key)) continue
    out[key] = withoutAnnotations(item, !map && MAPS.has(key))
  }
  return out
}

const ajvDocument = (modules: AjvModules, workloads: readonly Workload[]): Subject => {
  const docs = workloads.map((w) => ({
    w,
    copy: withoutAnnotations(w.document) as object,
    functions: undefined as (Validate | undefined)[] | undefined,
  }))
  const resolve = (): Compiled => {
    let schemas = 0
    let issues = 0
    for (const doc of docs) {
      if (doc.functions !== undefined) continue
      const ajv = newAjv(modules, doc.w.dialect)
      try {
        ajv.addSchema(doc.copy, "doc", undefined, false)
      } catch {
        // a document Ajv cannot register: every check of it is an issue
        doc.functions = doc.w.checks.map(() => undefined)
        schemas += doc.w.checks.length
        issues += doc.w.checks.length
        continue
      }
      doc.functions = doc.w.checks.map((check) => {
        schemas++
        try {
          const validate = ajv.getSchema(`doc#${fragment(check.pointer)}`)
          if (validate === undefined) issues++
          return validate
        } catch {
          issues++
          return undefined
        }
      })
    }
    return { schemas, issues }
  }
  return {
    compile: resolve,
    pass: () => {
      resolve()
      const out = tally()
      for (const doc of docs)
        doc.w.checks.forEach((check, index) => {
          const validate = doc.functions?.[index]
          if (validate === undefined) out.issues++
          else if (validate(check.value)) out.valid++
          else out.invalid++
        })
      return out
    },
  }
}

/** The subject of `tool` and `api` over the workloads; imports the tool's modules (the jv build, or Ajv). */
export const subject = async (tool: Tool, api: Api, workloads: readonly Workload[]): Promise<Subject> => {
  if (tool === "jv") {
    const jv = await import("@api-spec/jv")
    return api === "schema" ? jvSchema(jv, workloads) : jvDocument(jv, workloads)
  }
  const modules = loadAjv()
  return api === "schema" ? ajvSchema(modules, workloads) : ajvDocument(modules, workloads)
}
