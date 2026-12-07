// Spectral 6.17.1 as the oracle: its functions, rulesets and lint runs, and adapters that let fast-lint's functions run
// inside Spectral (formats mapped to @api-spec/lint-model's objects, stable document and inventory views).

import { existsSync } from "node:fs"
import { createRequire } from "node:module"
import type { Format, FunctionContext, FunctionResult, JsonPath, RuleFunction } from "@api-spec/lint-core"
import * as model from "@api-spec/lint-model"
import * as mine from "../src/index.ts"

const require = createRequire(import.meta.url)

/** A value of Spectral's untyped CommonJS modules. */
export type Js = ReturnType<typeof require>

export const spectralCore = require("@stoplight/spectral-core")
export const spectralFunctions = require("@stoplight/spectral-functions")
export const spectralFormats = require("@stoplight/spectral-formats")
export const spectralParsers = require("@stoplight/spectral-parsers")
export const spectralRulesets = require("@stoplight/spectral-rulesets")
export const oasFunctionsOracle = require("@stoplight/spectral-rulesets/dist/oas/functions")
export const sharedOracle = {
  uniquenessTags: require("@stoplight/spectral-rulesets/dist/shared/functions").uniquenessTags,
  serverVariables: require("@stoplight/spectral-rulesets/dist/shared/functions/serverVariables").default,
}
const aas = (name: string): Js => require(`@stoplight/spectral-rulesets/dist/asyncapi/functions/${name}`)
export const asyncApiOracle = {
  asyncApi2ChannelServers: aas("asyncApi2ChannelServers").default,
  asyncApi2MessageExamplesValidation: aas("asyncApi2MessageExamplesValidation").default,
  asyncApi2MessageIdUniqueness: aas("asyncApi2MessageIdUniqueness").default,
  asyncApi2OperationIdUniqueness: aas("asyncApi2OperationIdUniqueness").default,
  asyncApiChannelParameters: aas("asyncApiChannelParameters").default,
  asyncApiDocumentSchema: aas("asyncApiDocumentSchema").asyncApiDocumentSchema,
  asyncApiPayloadValidation: aas("asyncApiPayloadValidation").default,
  asyncApiSchemaValidation: aas("asyncApiSchemaValidation").default,
  asyncApiSecurity: aas("asyncApiSecurity").default,
}
export const mergeTraitsOracle = aas("utils/mergeTraits").mergeTraits
export const prepareResultsOracle = aas("asyncApiDocumentSchema").prepareResults

/** The OpenAPI document schemas as spectral-rulesets ships them, and the schemas they reference. */
export const oasSchemas = (): mine.OasDocumentSchemas => {
  const dir = "@stoplight/spectral-rulesets/dist/oas/schemas"
  return {
    oas2_0: require(`${dir}/oas/v2.0.json`),
    oas3_0: require(`${dir}/oas/v3.0.json`),
    oas3_1: require(`${dir}/oas/v3.1/index.json`),
    oas3_2: require(`${dir}/oas/v3.2/index.json`),
    references: [
      require(`${dir}/json-schema/draft-04.json`),
      require(`${dir}/json-schema/draft-2020-12/index.json`),
      require(`${dir}/json-schema/draft-2020-12/validation.json`),
      require(`${dir}/oas/v3.1/dialect.schema.json`),
      require(`${dir}/oas/v3.1/meta.schema.json`),
      require(`${dir}/oas/v3.2/dialect.schema.json`),
      require(`${dir}/oas/v3.2/meta.schema.json`),
    ],
  }
}

export const asyncApiSpecs = (): mine.AsyncApiSpecs => require("@asyncapi/specs").schemas

export const documentFunctions = mine.createDocumentSchemaFunctions({ oas: oasSchemas(), asyncapi: asyncApiSpecs() })

/** Every Spectral function and its fast-lint counterpart, by name. */
export const PAIRS: Readonly<Record<string, readonly [Js, RuleFunction]>> = (() => {
  const out: Record<string, readonly [Js, RuleFunction]> = {}
  const add = (oracle: Record<string, Js>, registry: Readonly<Record<string, RuleFunction>>): void => {
    for (const [name, fn] of Object.entries(registry)) if (oracle[name] !== undefined) out[name] = [oracle[name], fn]
  }
  add(spectralFunctions, mine.coreFunctions)
  add(oasFunctionsOracle, mine.oasFunctions)
  add(oasFunctionsOracle, documentFunctions)
  add(sharedOracle, mine.sharedFunctions)
  add(asyncApiOracle, mine.asyncApiFunctions)
  add(asyncApiOracle, documentFunctions)
  return out
})()

/** fast-lint's format object for a Spectral format (by display name). */
const MODEL_FORMATS = new Map<string, Format>(
  Object.values(model)
    .filter((value): value is Format => typeof value === "function" && "displayName" in value)
    .map((format) => [format.displayName, format]),
)

const formatSets = new WeakMap<object, Set<Format>>()

/** The same formats as @api-spec/lint-model's objects (one set per Spectral set, as a document keeps its formats). */
export const toModelFormats = (formats: Iterable<Js> | null | undefined): Set<Format> | null | undefined => {
  if (formats === null || formats === undefined) return formats
  let set = formatSets.get(formats)
  if (set === undefined) {
    set = new Set([...formats].map((format: Js) => MODEL_FORMATS.get(format.displayName)!))
    formatSets.set(formats, set)
  }
  return set
}

const views = new WeakMap<object>()

const memo = <T>(key: object, build: () => T): T => {
  if (!views.has(key)) views.set(key, build())
  return views.get(key)
}

/** A Spectral document as fast-lint's functions see it. */
export const documentView = (doc: Js): Js =>
  memo(doc, () => ({
    get source() {
      return doc.source ?? null
    },
    get data() {
      return doc.data
    },
    get diagnostics() {
      return doc.diagnostics ?? []
    },
    get formats() {
      return toModelFormats(doc.formats)
    },
    getRangeForJsonPath: (path: JsonPath, closest?: boolean) => doc.getRangeForJsonPath?.(path, closest),
    trapAccess: <T extends object>(obj: T): T => (doc.trapAccess === undefined ? obj : doc.trapAccess(obj)),
  }))

/** A Spectral document inventory as fast-lint's functions see it. */
export const inventoryView = (inventory: Js): Js =>
  memo(inventory, () => ({
    get document() {
      return documentView(inventory.document ?? {})
    },
    get resolved() {
      return inventory.resolved
    },
    get unresolved() {
      return inventory.unresolved
    },
    get formats() {
      return toModelFormats(inventory.formats)
    },
    get graph() {
      return inventory.graph ?? null
    },
    referencedDocuments: {},
    findAssociatedItemForPath: (path: JsonPath, resolved: boolean) => {
      const item = inventory.findAssociatedItemForPath?.(path, resolved) ?? null
      return item === null ? null : { ...item, document: documentView(item.document) }
    },
  }))

/** Spectral's function context seen by fast-lint's functions. */
export const toContext = (context: Js): FunctionContext => ({
  document: documentView(context.document ?? {}),
  documentInventory: inventoryView(context.documentInventory ?? {}),
  rule: context.rule ?? { resolved: true },
  path: context.path ?? [],
})

/** A fast-lint function wrapped for Spectral's rulesets (name and options validator kept). */
export const forSpectral = (fn: RuleFunction): Js => {
  const wrapped = function (this: unknown, input: unknown, options: unknown, context: Js) {
    return fn(input, options, toContext(context))
  }
  Object.defineProperty(wrapped, "name", { value: fn.name })
  return Object.assign(wrapped, { validator: fn.validator })
}

/** A deep copy of a Spectral ruleset definition with every known function replaced by fast-lint's. */
export const swapFunctions = (ruleset: Js, replace: (fn: Js) => Js = defaultReplace): Js => {
  const rules: Record<string, Js> = {}
  for (const [name, rule] of Object.entries<Js>(ruleset.rules)) {
    const then = Array.isArray(rule.then)
      ? rule.then.map((t: Js) => ({ ...t, function: replace(t.function) }))
      : { ...rule.then, function: replace(rule.then.function) }
    // oxlint-disable-next-line unicorn/no-thenable -- a Spectral rule's `then` clause, not a promise
    rules[name] = { ...rule, then }
  }
  return { ...ruleset, rules }
}

const BY_ORACLE = new Map<Js, RuleFunction>(Object.values(PAIRS).map(([oracle, fn]) => [oracle, fn]))

const defaultReplace = (fn: Js): Js => {
  const own = BY_ORACLE.get(fn)
  if (own === undefined) throw new Error(`no fast-lint function for ${fn.name}`)
  return forSpectral(own)
}

/** Results normalized for comparison (`undefined` → `[]`, path segments as strings). */
export const normalize = (results: readonly FunctionResult[] | undefined | void): string =>
  JSON.stringify(
    (results ?? []).map((r) => ({ message: r.message, ...(r.path === undefined ? {} : { path: r.path.map(String) }) })),
  )

/** What a call throws, normalized: the error class, codes, messages and paths (AggregateError flattened). */
export const thrown = (call: () => unknown): string => {
  try {
    call()
    return "ok"
  } catch (error: Js) {
    const list = Array.isArray(error?.errors) ? error.errors : [error]
    return JSON.stringify(list.map((e: Js) => [e?.code ?? null, e?.message, e?.path ?? null]))
  }
}

export const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
export const FULL = process.env["FAST_LINT_FULL"] === "1"
export const hasCorpus = (): boolean => existsSync(CORPUS)

/** The context of one differential call: what the document, inventory and rule look like. */
export interface CaseContext {
  readonly path?: JsonPath
  /** Names of spectral-formats exports (`oas3`, `oas3_0`, ...); `null`: no formats. */
  readonly formats?: readonly string[] | null
  /** The document's (unresolved) data. */
  readonly data?: unknown
  /** The resolved tree (default: `data`). */
  readonly resolved?: unknown
  readonly source?: string | null
  readonly rule?: { readonly resolved: boolean }
  /** The dependency graph's `overallOrder()`; `null`: no graph. */
  readonly graph?: readonly string[] | null
  /** `findAssociatedItemForPath` returns a document that orders keys like this function. */
  readonly trapAccess?: <T extends object>(value: T) => T
}

/** A Spectral function context for a case. */
export const spectralContext = (spec: CaseContext): Js => {
  const formats =
    spec.formats === null ? null : new Set((spec.formats ?? []).map((name) => spectralFormats[name] as unknown))
  const document = {
    source: spec.source ?? null,
    data: spec.data,
    diagnostics: [],
    formats,
    getRangeForJsonPath: () => undefined,
    trapAccess: spec.trapAccess ?? (<T extends object>(value: T): T => value),
  }
  const graph = spec.graph === null ? null : { overallOrder: () => [...(spec.graph ?? [])] }
  const documentInventory = {
    document,
    formats,
    resolved: spec.resolved === undefined ? spec.data : spec.resolved,
    unresolved: spec.data,
    graph,
    referencedDocuments: {},
    findAssociatedItemForPath: (path: JsonPath) =>
      spec.trapAccess === undefined ? null : { document, path, missingPropertyPath: path },
  }
  return { document, documentInventory, rule: spec.rule ?? { resolved: true }, path: spec.path ?? [] }
}

/** The normalized outcome of a call: results, or what it throws (option errors in detail). */
export const outcome = async (call: () => unknown): Promise<string> => {
  try {
    return normalize((await call()) as FunctionResult[] | undefined)
  } catch (error: Js) {
    if (!Array.isArray(error?.errors)) return "throws"
    return `throws ${JSON.stringify(error.errors.map((e: Js) => [e.code, e.message, e.path]))}`
  }
}

/** Runs Spectral's function and fast-lint's on the same input, options and context. */
export const compare = async (
  name: string,
  input: unknown,
  options: unknown,
  spec: CaseContext = {},
): Promise<{ readonly expected: string; readonly actual: string }> => {
  const [oracle, fn] = PAIRS[name]!
  if (process.env["FAST_LINT_COUNT"] === "1") console.log(`compare ${name}`)
  const context = spectralContext(spec)
  const expected = await outcome(() => oracle(input, options, context))
  const actual = await outcome(() => fn(input, options, toContext(spectralContext(spec))))
  return { expected, actual }
}
