// Shared parts of the info, docs, tags, servers and security rules: the IR rule shell and its tree rule (a port is a
// `defineRule` definition built per request: profile, options, facets, alias), option checks, the document and its
// version as a visit reads them, Redocly's message helpers and the OpenAPI 3.0 `x-webhooks` walk of Redocly's vendor
// facet. The class X rules (Redocly's `no-duplicated-tag-names`, `operation-security-required`) are collectors.

import {
  AspecLintError,
  defineRule,
  fromPointer,
  getPath,
  getProp,
  getString,
  isObject,
  type FormatFamily,
  type JsonPath,
  type NativeRule,
  type NodeView,
  type ParentView,
  type Report,
  type RuleContext,
  type RuleDefinition,
} from "../../../core/index.ts"
import { hasVendorFacet } from "../types.ts"
import type { NativeProfile, NativeRuleImplementation, NativeRuleRequest } from "./types.ts"

/** Redocly's rule documentation. */
export const REDOCLY_DOCS = "https://redocly.com/docs/cli/rules"

export const OPENAPI: readonly FormatFamily[] = ["openapi"]
export const ASYNCAPI: readonly FormatFamily[] = ["asyncapi"]
export const API: readonly FormatFamily[] = ["openapi", "asyncapi"]

/** A port as built: its id is the IR rule's name. */
export type PortRule<S = unknown> = Omit<RuleDefinition<S>, "id">

/** A request's port. */
export type Port = (request: NativeRuleRequest) => PortRule

/** A port with the fields every port of the group shares (`warn`: the catalog sets the severity). */
export const port = <S = undefined>(parts: Omit<RuleDefinition<S>, "id" | "severity">): PortRule<S> => ({
  severity: "warn",
  ...parts,
})

/** The parts of the IR rule an implementation writes besides its port; the rest are the compiler's. */
export interface RuleShell {
  readonly families: readonly FormatFamily[]
  readonly documentationUrl?: string | null
}

/** A native rule over the bundle run as its port (the compiler names it and sets its severity and formats). */
export const nativeRule = (name: string, shell: RuleShell, tree: PortRule): NativeRule => ({
  type: "native",
  name,
  description: null,
  message: null,
  severity: 1,
  recommended: true,
  formats: null,
  documentationUrl: shell.documentationUrl ?? null,
  needs: "raw",
  options: {},
  families: shell.families,
  tree: defineRule({ ...tree, id: name }),
})

// ---------------------------------------------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------------------------------------------

/** An option's check: what it must be, and whether a value is that. */
export interface OptionCheck {
  readonly expected: string
  readonly test: (value: unknown) => boolean
}

export const BOOLEAN: OptionCheck = { expected: "a boolean", test: (value) => typeof value === "boolean" }

export const STRINGS: OptionCheck = {
  expected: "an array of strings",
  test: (value) => Array.isArray(value) && value.every((item) => typeof item === "string"),
}

/** The strings of an option checked by `STRINGS`. */
export const strings = (value: unknown): string[] =>
  [value].flat().filter((item): item is string => typeof item === "string")

export const oneOf = (...values: readonly string[]): OptionCheck => ({
  expected: values.map((value) => `"${value}"`).join(" or "),
  test: (value) => typeof value === "string" && values.includes(value),
})

/**
 * The options with the defaults under them. The native profile rejects unknown and invalid options; the Redocly
 * profile ignores unknown ones, as Redocly does, and rejects invalid known ones.
 */
export const resolveOptions = (
  request: NativeRuleRequest,
  defaults: Readonly<Record<string, unknown>>,
  checks: Readonly<Record<string, OptionCheck>>,
): Readonly<Record<string, unknown>> => {
  for (const [name, value] of Object.entries(request.options)) {
    const check = checks[name]
    if (check === undefined) {
      if (request.profile !== "redocly")
        throw new AspecLintError("ruleset-invalid", `"${name}" is not an option of this rule`)
    } else if (!check.test(value)) throw new AspecLintError("ruleset-invalid", `"${name}" must be ${check.expected}`)
  }
  return { ...defaults, ...request.options }
}

/** True under the Redocly profile. */
export const isRedocly = (request: NativeRuleRequest): boolean => request.profile === "redocly"

/** An implementation from its parts; both profiles unless given. */
export const implementation = (parts: {
  readonly profiles?: readonly NativeProfile[]
  readonly defaults?: Readonly<Record<string, unknown>>
  readonly pins?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  readonly create: (request: NativeRuleRequest) => NativeRule
}): NativeRuleImplementation => ({
  profiles: parts.profiles ?? ["native", "redocly"],
  defaults: parts.defaults ?? {},
  pins: parts.pins ?? {},
  create: parts.create,
})

/** True when the request selects `facet` (a rule without facets selects all of its checks). */
export const selects = (request: NativeRuleRequest, facet: string): boolean =>
  request.facets.includes(facet) || request.facets.includes(null)

/**
 * True when the request selects Redocly's OpenAPI 3.0 `x-webhooks` (its vendor facet, under its profile): each Redocly
 * alias of a rule has its own `x-webhooks` cells (`x-webhooks:<facet>`), so both of `security-defined` and
 * `security-scopes-defined` lint them, as Redocly does.
 */
export const lintsXWebhooks = (request: NativeRuleRequest): boolean =>
  request.profile === "redocly" && hasVendorFacet(request, "x-webhooks")

// ---------------------------------------------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------------------------------------------

/** Redocly's spec versions (`detectSpec`), from the document's version member. */
export type SpecVersion = "oas2" | "oas3_0" | "oas3_1" | "oas3_2" | "async2" | "async3" | undefined

const VERSIONS: readonly (readonly [string, RegExp, SpecVersion])[] = [
  ["swagger", /^2\./, "oas2"],
  ["openapi", /^3\.0/, "oas3_0"],
  ["openapi", /^3\.1/, "oas3_1"],
  ["openapi", /^3\.2/, "oas3_2"],
  ["asyncapi", /^2\./, "async2"],
  ["asyncapi", /^3\./, "async3"],
]

export const specVersion = (root: unknown): SpecVersion => {
  for (const [member, pattern, version] of VERSIONS) {
    const value = getProp(root, member)
    if (typeof value === "string" && pattern.test(value)) return version
  }
  return undefined
}

/** The per-document state of a port that reads its document: the root, found once. */
export interface Root {
  root: unknown
}

/** A node a port reads: the visited node or a kind node above it. */
type Node = NodeView | ParentView

/** The document: the value of the topmost kind node above (the data the walk crawls). */
export const documentOf = (node: Node): unknown => {
  let top: Node = node
  for (let parent = top.parent(); parent !== undefined; parent = top.parent()) top = parent
  return top.value
}

/** The document of a visit, found on the first visit of the run. */
export const rootOf = (node: NodeView, ctx: RuleContext<Root>): unknown => {
  const state = ctx.state
  if (state.root === undefined) state.root = documentOf(node)
  return state.root
}

/** A fresh `Root` state (the `create` of a port that reads its document). */
export const rootState = (): Root => ({ root: undefined })

/** The spec version of a node's document, from its version member (Redocly's `detectSpec`). */
export const versionOf = (node: Node): SpecVersion => specVersion(documentOf(node))

/** The node holding a node's list (the reference site's holder for a node reached through a `$ref`). */
export const ownerOf = (node: Node): ParentView | undefined => {
  const parent = node.parent()
  return parent?.kind.endsWith(":Reference") === true ? parent.parent() : parent
}

/** A report at a place of the bundle (an absolute path); the report's other members as given. */
export const at = (path: JsonPath, report: Omit<Report, "at">): Report => ({ ...report, at: path })

// ---------------------------------------------------------------------------------------------------------------
// Redocly
// ---------------------------------------------------------------------------------------------------------------

/** Redocly's `missingRequiredField`. */
export const missingField = (type: string, field: string): string => `${type} object should contain \`${field}\` field.`

/** Redocly's `fieldNonEmpty`. */
export const emptyField = (type: string, field: string): string =>
  `${type} object \`${field}\` must be non-empty string.`

/**
 * Redocly's `validateDefinedAndNonEmpty` of an object's value: a missing or falsy member, reported at the member's key
 * with the message of the object's Redocly type.
 */
export const definedAndNonEmptyIn = (
  object: unknown,
  type: string,
  field: string,
  report: (report: { message: string; path: JsonPath; onKey: true }) => void,
): void => {
  const value = getProp(object, field)
  if (value === undefined) report({ message: missingField(type, field), path: [field], onKey: true })
  else if (!value) report({ message: emptyField(type, field), path: [field], onKey: true })
}

// ---------------------------------------------------------------------------------------------------------------
// OpenAPI 3.0 `x-webhooks` (Redocly's vendor facet)
// ---------------------------------------------------------------------------------------------------------------

export const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"]

/** A `$ref` of the bundle (`#/...`), followed once: its target and path; other values as they are. */
export const followLocal = (root: unknown, value: unknown): { value: unknown; path: JsonPath | undefined } => {
  const ref = getString(value, "$ref")
  if (ref === undefined || !ref.startsWith("#")) return { value, path: undefined }
  const path = fromPointer(ref)
  return { value: getPath(root, path), path }
}

/** An object written under `x-webhooks`: its value and path below the document. */
export interface XWebhookObject {
  readonly value: unknown
  readonly path: JsonPath
}

/**
 * The path items of the `x-webhooks` of an OpenAPI 3.0 document (Redocly's `WebhooksMap`), at their written paths; a
 * path item written as a `$ref` is followed. Other versions have none.
 */
export const xWebhookPathItems = (document: { readonly value: unknown }): XWebhookObject[] => {
  const root = document.value
  const hooks = getProp(root, "x-webhooks")
  if (specVersion(root) !== "oas3_0" || !isObject(hooks)) return []
  return Object.entries(hooks).flatMap(([name, written]) => {
    const item = followLocal(root, written)
    return isObject(item.value) ? [{ value: item.value, path: item.path ?? ["x-webhooks", name] }] : []
  })
}

/** The operations of the `x-webhooks` path items. */
export const xWebhookOperations = (document: { readonly value: unknown }): XWebhookObject[] =>
  xWebhookPathItems(document).flatMap(({ value, path }) =>
    METHODS.flatMap((method) => {
      const operation = getProp(value, method)
      return isObject(operation) ? [{ value: operation, path: [...path, method] }] : []
    }),
  )
