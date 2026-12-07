// Shared parts of the security pack (roadmap C12, design 15 §15.9): the rule shell of a pack rule (native profile
// only: the pack's vendors are the Spectral OWASP ruleset, a third-party Spectral ruleset whose own rules run under
// its ids, and vacuum, which has no profile, D-54) around its tree rule, option checks, local references of the
// bundle, and the names messages use for operations and responses. A pack rule's tree rule reads the rule's resolved
// options (`ctx.options`) and visits every (value, kind, scope) node (`once: false`).

import {
  defineRule,
  fromPointer,
  getPath,
  getProp,
  getString,
  isObject,
  type JsonPath,
  type NativeRule,
  type NodeView,
  type RuleContext,
  type RuleDefinition,
} from "../../../core/index.ts"
import { OPENAPI, resolveOptions, versionOf, type OptionCheck } from "../meta/support.ts"
import type { NativeRuleImplementation, NativeRuleRequest } from "../types.ts"

export { BOOLEAN, documentOf, STRINGS, strings, versionOf } from "../meta/support.ts"

const compiled = new Map<string, RegExp>()

/** A regular expression option's value compiled once (`i` flag with `ignoreCase`). */
export const regex = (source: unknown, flags = ""): RegExp => {
  const key = `${flags}/${String(source)}`
  let found = compiled.get(key)
  if (found === undefined) compiled.set(key, (found = new RegExp(String(source), flags)))
  return found
}

/** An option that is a valid regular expression. */
export const PATTERN: OptionCheck = {
  expected: "a regular expression",
  test: (value) => {
    if (typeof value !== "string") return false
    try {
      regex(value)
      return true
    } catch {
      return false
    }
  },
}

/** The options of a pack rule. */
export interface PackOptions {
  readonly defaults?: Readonly<Record<string, unknown>>
  readonly checks?: Readonly<Record<string, OptionCheck>>
  /** Options a vendor's alias fixes under the native profile (chapter 15 "pins"), by vendor. */
  readonly pins?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  /** Options an alias fixes when two aliases of one vendor differ (vacuum's `-strict` twin), by alias. */
  readonly aliasPins?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}

/** The parts of a pack rule's tree rule; the pack fixes the rest (`warn`, OpenAPI, every node visited). */
export type PortParts<S> = Omit<RuleDefinition<S>, "severity" | "families" | "once">

/** A pack rule's tree rule. */
export const port = <S = undefined>(parts: PortParts<S>): RuleDefinition<S> =>
  defineRule<S>({ severity: "warn", families: OPENAPI, once: false, ...parts })

/** The options of a request: an alias's own pins under the written options, the defaults under both. */
const optionsOf = (rule: PackOptions, request: NativeRuleRequest): Readonly<Record<string, unknown>> => {
  const alias = request.alias ?? undefined
  const pinned = alias === undefined ? undefined : rule.aliasPins?.[alias]
  const options = resolveOptions(request, rule.defaults ?? {}, rule.checks ?? {})
  return { ...options, ...pinned, ...request.options }
}

/** The native implementation of a pack rule (OpenAPI documents, native profile): its tree rule with its options. */
export const packRule = <S>(tree: RuleDefinition<S>, rule: PackOptions = {}): NativeRuleImplementation => ({
  profiles: ["native"],
  families: OPENAPI,
  defaults: rule.defaults ?? {},
  pins: rule.pins ?? {},
  create: (request: NativeRuleRequest): NativeRule => ({
    type: "native",
    name: tree.id,
    description: null,
    message: null,
    severity: 1,
    recommended: true,
    formats: null,
    documentationUrl: null,
    needs: "raw",
    options: optionsOf(rule, request),
    families: OPENAPI,
    tree,
  }),
})

// ---------------------------------------------------------------------------------------------------------------
// Documents and references
// ---------------------------------------------------------------------------------------------------------------

/** A value and where it is in the bundle. */
export interface Placed {
  readonly value: unknown
  readonly path: JsonPath
}

/** A value with its local `$ref`s followed (chains included); the last site when a reference does not resolve. */
export const deref = (root: unknown, placed: Placed): Placed => {
  let current = placed
  const seen = new Set<string>()
  for (let ref = getString(current.value, "$ref"); ref?.startsWith("#") === true;) {
    if (seen.has(ref)) return current
    seen.add(ref)
    const path = fromPointer(ref)
    const value = getPath(root, path)
    if (value === undefined) return current
    current = { value, path }
    ref = getString(value, "$ref")
  }
  return current
}

/** Reports at a place of the bundle (an absolute path). */
export const reportAt = <S>(ctx: RuleContext<S>, at: JsonPath, message: string): void => ctx.report({ message, at })

/** True for OpenAPI 3.x documents. */
export const isOas3 = (node: NodeView): boolean => versionOf(node) !== "oas2"

/** The members of an object value (none for anything else). */
export const entriesOf = (value: unknown): [string, unknown][] => (isObject(value) ? Object.entries(value) : [])

/** A member looked up without regard to case (header names), undefined when absent. */
export const hasKeyIgnoringCase = (value: unknown, key: string): boolean =>
  entriesOf(value).some(([name]) => name.toLowerCase() === key.toLowerCase())

// ---------------------------------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------------------------------

/** An operation as messages name it: its method and path (`"post /pets"`). */
export const operationName = (operation: NodeView): string => {
  const item = operation.parent("oas:PathItem")
  return JSON.stringify(`${String(operation.key)} ${String(item?.key)}`)
}

/** True for an operation of the API's own paths (not a callback's, webhook's or a component's). */
export const isPathOperation = (operation: NodeView): boolean =>
  operation.parent("oas:PathItem")?.parent()?.kind === "oas:Paths"

/** A JSON Schema `type` names `type` (a string, or a list of types in OpenAPI 3.1+). */
export const hasType = (value: unknown, type: string): boolean => {
  const types = getProp(value, "type")
  return types === type || (Array.isArray(types) && types.includes(type))
}
