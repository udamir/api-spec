// The converter helpers (design chapter 16 §16.4.8, §16.7.3): visitors of tree rules that call a Spectral function as
// Spectral's runner calls it at a match of the rule's `given`. `aspec lint convert --emit ts` writes them into the
// TypeScript it generates: `spectralKernel` for Spectral's core functions, `hosted` for a ruleset's own functions
// (imported from their modules). The function gets the lint targets of `field` (Spectral's field resolution), its
// options and Spectral's function context; for a rule on Spectral's resolved tree (`resolved: true`, a tree rule with
// `follow: "resolved"`) the value the resolved tree has at the match and paths of that tree, which the reports map back
// to where the values are written. Messages are the rule's Spectral template with the function's message as `{{error}}`
// (the other placeholders are filled in by the results pipeline, as for every result).

import {
  getPath,
  type BundleFacts,
  type DocumentView,
  type Format,
  type FunctionContext,
  type InventoryView,
  type JsonPath,
  type NodeView,
  type ResolvedValues,
  type RuleContext,
  type RuleView,
  type Visitor,
} from "@api-spec/lint-core"
import { failedMessage, FunctionFailure, resolvedValues, resultParts, threwMessage } from "@api-spec/lint-engine"
import { coreFunctions } from "@api-spec/lint-functions"
import { selectField } from "@api-spec/lint-query"
import { spectralFormats } from "./modules.ts"

/**
 * A Spectral rule function as a ruleset declares it, `(input, options, context)`: any parameter types are accepted
 * (they are the function's own business), the result is checked when it returns. Frozen: semver from 1.0 (a type of
 * the converter helpers, design §16.4.8).
 */
export type HostedFunction = (input: never, options: never, context: never) => unknown

/**
 * One `then` item of the Spectral rule: the function's lint targets and options. Frozen: semver from 1.0 (a type of the
 * converter helpers, design §16.4.8); one options object: new optional fields are minor, their default keeps the
 * previous behaviour.
 */
export interface SpectralThen {
  /** Spectral's `field`: `@key`, a JSONPath (`$…`) or a lodash path below the matched value. */
  readonly field?: string
  /** Spectral's `functionOptions`: the function's options (`null` when absent, as Spectral passes them). */
  readonly functionOptions?: unknown
  /** The `given` ends in `~`: the function gets the matched member's key. */
  readonly key?: boolean
}

/**
 * The Spectral rule a function runs for: what its context's `rule` holds, and the rule's message. Frozen: semver from
 * 1.0 (a type of the converter helpers, design §16.4.8); one options object: new optional fields are minor, their
 * default keeps the previous behaviour.
 */
export interface SpectralRuleInfo {
  /** The rule's name: `context.rule.name`. */
  readonly name: string
  /** Spectral's message template (`{{error}}`, `{{property}}`, `{{path}}`, `{{value}}`, `{{description}}`). */
  readonly message?: string
  /** The rule's description: the message when the rule has none, and `{{description}}`. */
  readonly description?: string
  /** The rule's severity (default `warn`): `context.rule.severity`. */
  readonly severity?: "error" | "warn" | "info" | "hint"
  /** Spectral's `resolved` (the default): the function sees the resolved tree. */
  readonly resolved?: boolean
  /** Spectral's format names (`oas3`, `aas2_6`), as `context.rule.formats` gives them. */
  readonly formats?: readonly string[]
}

/**
 * The names of Spectral's core functions (`@stoplight/spectral-functions`). Frozen: semver from 1.0 (a type of the
 * converter helpers, design §16.4.8); a new name is minor (it widens what `spectralKernel` accepts).
 */
export type SpectralCoreFunction =
  | "alphabetical"
  | "casing"
  | "defined"
  | "enumeration"
  | "falsy"
  | "length"
  | "or"
  | "pattern"
  | "schema"
  | "truthy"
  | "typedEnum"
  | "undefined"
  | "unreferencedReusableObject"
  | "xor"

const SEVERITIES = { error: 0, warn: 1, info: 2, hint: 3 } as const

const isFormat = (value: unknown): value is Format => typeof value === "function"

const formatsOf = (names: readonly string[] | undefined): readonly Format[] | null =>
  names === undefined
    ? null
    : names.flatMap((name) => {
        const format: unknown = Reflect.get(spectralFormats, name)
        return isFormat(format) ? [format] : []
      })

/** Spectral's `context.rule` of the rule. */
const ruleView = (info: SpectralRuleInfo): RuleView => ({
  name: info.name,
  description: info.description ?? null,
  message: info.message ?? null,
  severity: SEVERITIES[info.severity ?? "warn"],
  resolved: info.resolved !== false,
  formats: formatsOf(info.formats),
})

/** What the functions of one document read: the document, its inventory and Spectral's resolved tree. */
interface Host {
  readonly document: DocumentView
  readonly inventory: InventoryView
  resolved(): ResolvedValues
}

/** What the views read of the bundle's facts. */
type Facts = Pick<BundleFacts, "source" | "data" | "root" | "range">

/** No facts: a walk of the resolved tree (no rule of a module walks it), nothing known of the document. */
const NO_FACTS: Facts = { source: null, data: undefined }

const hosts = new WeakMap<Facts, Host>()

/** The document's views (Spectral's `IDocument` and `IDocumentInventory` of the entry), built once per document. */
const hostOf = (facts: Facts): Host => {
  let host = hosts.get(facts)
  if (host !== undefined) return host
  const data = facts.data
  const document: DocumentView = {
    source: facts.source,
    data,
    diagnostics: [],
    getRangeForJsonPath: (path) => facts.range?.(path),
    trapAccess: (object) => object,
    parserResult: { data, diagnostics: [] },
  }
  let values: ResolvedValues | undefined
  const resolved = (): ResolvedValues => (values ??= resolvedValues(facts.root ?? data, data))
  const inventory: InventoryView = {
    document,
    get resolved() {
      return resolved().tree
    },
    unresolved: data,
    graph: null,
    referencedDocuments: {},
    findAssociatedItemForPath: (path) => ({ document, path, missingPropertyPath: path }),
  }
  host = { document, inventory, resolved }
  hosts.set(facts, host)
  return host
}

/** Where a function runs: the value it gets, the paths of its tree, and how they map to written paths. */
interface Match {
  readonly value: unknown
  readonly path: JsonPath
  readonly written: (path: JsonPath) => JsonPath
}

const same = (path: JsonPath): JsonPath => path

/** The match on Spectral's resolved tree (an object there is the resolved tree's own), or on the entry as written. */
const matchOf = (node: NodeView, host: Host, resolved: boolean, key: boolean): Match => {
  const path = node.path
  if (key) return { value: node.key, path, written: same }
  if (!resolved) return { value: node.value, path, written: same }
  const values = host.resolved()
  const value = typeof node.value === "object" && node.value !== null ? getPath(values.tree, path) : node.value
  return { value, path, written: (at) => values.bundlePath(at) }
}

const isThenable = (value: unknown): boolean =>
  typeof value === "object" && value !== null && typeof Reflect.get(value, "then") === "function"

/** The report message: the rule's template with the function's message as `{{error}}`. */
const messageOf = (template: string, error: string): string => template.replaceAll("{{error}}", () => error)

interface Call {
  readonly fn: HostedFunction
  readonly name: string
  readonly then: SpectralThen
  readonly template: string
  readonly view: RuleView
}

/**
 * The function's results as reports at the places they name (default: the lint target). An output Spectral's runner
 * rejects is the rule's failure with the runner's message, at the lint target.
 */
const reportAll = (out: unknown, call: Call, at: { path: JsonPath; match: Match; ctx: RuleContext }): void => {
  if (out === undefined) return
  if (isThenable(out))
    throw new TypeError(`Function "${call.name}" returned a promise: asynchronous results are not hosted`)
  if (!Array.isArray(out))
    throw new FunctionFailure(failedMessage(call.name, "it returned something other than an array"), at.path)
  for (const item of out) {
    const parts = resultParts(item)
    if (parts === undefined) throw new FunctionFailure(failedMessage(call.name, "invalid result"), at.path)
    at.ctx.report({ message: messageOf(call.template, parts.message), at: at.match.written(parts.path ?? at.path) })
  }
}

/** The function's output at a lint target; a throw is the rule's failure, worded as Spectral's runner words it. */
const callAt = (call: Call, value: unknown, context: FunctionContext): unknown => {
  try {
    return Reflect.apply(call.fn, undefined, [value, call.then.functionOptions ?? null, context])
  } catch (error) {
    throw new FunctionFailure(threwMessage(call.name, error), context.path)
  }
}

const visitorOf =
  (call: Call): Visitor =>
  (node, ctx) => {
    const host = hostOf(ctx.bundle ?? NO_FACTS)
    const match = matchOf(node, host, call.view.resolved && ctx.bundle !== undefined, call.then.key === true)
    const context: { -readonly [K in keyof FunctionContext]: FunctionContext[K] } = {
      document: host.document,
      documentInventory: host.inventory,
      rule: call.view,
      path: match.path,
    }
    for (const target of selectField(match.value, call.then.field)) {
      const path = target.path.length > 0 ? [...match.path, ...target.path] : match.path
      context.path = path
      reportAll(callAt(call, target.value, context), call, { path, match, ctx })
    }
  }

const callOf = (fn: HostedFunction, name: string, then: SpectralThen, rule: SpectralRuleInfo): Call => ({
  fn,
  name,
  // oxlint-disable-next-line unicorn/no-thenable -- Spectral's `then` item
  then,
  // Spectral's message: the rule's template, else its description, else the function's message
  template: rule.message ?? rule.description ?? "{{error}}",
  view: ruleView(rule),
})

/**
 * A visitor that calls a ruleset's function at the match, as Spectral's runner calls it. Frozen: semver from 1.0 (a
 * converter helper, design §16.4.8: the TypeScript `aspec lint convert --emit ts` writes calls it into users'
 * repositories).
 */
export const hosted = (fn: HostedFunction, then: SpectralThen, rule: SpectralRuleInfo): Visitor =>
  visitorOf(callOf(fn, fn.name, then, rule))

/**
 * A visitor that calls one of Spectral's core functions at the match (aspec lint's implementation of it); throws a
 * `TypeError` for a name that is not one. Frozen: semver from 1.0 (a converter helper, design §16.4.8: the TypeScript
 * `aspec lint convert --emit ts` writes calls it into users' repositories).
 */
export const spectralKernel = (name: SpectralCoreFunction, then: SpectralThen, rule: SpectralRuleInfo): Visitor => {
  const fn = coreFunctions[name]
  if (fn === undefined) throw new TypeError(`"${name}" is not one of Spectral's core functions`)
  return visitorOf(callOf(fn, name, then, rule))
}
