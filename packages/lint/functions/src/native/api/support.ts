// Shared support of the native API rules (C4b): the builder from a rule body to a `NativeRuleImplementation`, the
// request's profile, facets and options, references in the bundle (Redocly's `resolve`), and the places Redocly reports
// at (`location`, `rawLocation`, the key at the referencing site).

import {
  fromPointer,
  getPath,
  getProp,
  getString,
  isObject,
  isObjectLike,
  isPathPrefix,
  type JsonPath,
  type ModelNode,
  type NativeRule,
  type NativeRuleContext,
} from "@aspec/lint-core"
import { hasVendorFacet } from "../types.ts"
import type { NativeProfile, NativeRuleImplementation, NativeRuleRequest, RuleBody } from "./types.ts"
import { withXWebhooks } from "./x-webhooks.ts"

/** Redocly's rule documentation (the `reference` of its problems). */
export const REDOCLY_DOCS = "https://redocly.com/docs/cli/rules/oas"

const BOTH: readonly NativeProfile[] = ["redocly", "native"]

/** The IR rule of a body; name, severity and formats are placeholders the catalog compilation replaces. */
const irRule = (id: string, docs: string | null, request: NativeRuleRequest, body: RuleBody): NativeRule => ({
  type: "native",
  name: id,
  description: null,
  message: null,
  severity: 1,
  recommended: true,
  formats: null,
  documentationUrl: request.profile === "redocly" && docs !== null ? `${REDOCLY_DOCS}/${docs}` : null,
  on: body.on,
  needs: body.needs ?? "raw",
  options: request.options,
  families: body.families ?? ["openapi"],
  ...(body.reportsUnresolvedReferences === true ? { reportsUnresolvedReferences: true } : {}),
  ...(body.create === undefined ? {} : { create: () => body.create?.() }),
  check: (node, context, state) => body.check?.(node, context, state),
  ...(body.finalize === undefined ? {} : { finalize: (state, context) => body.finalize?.(state, context) }),
})

/**
 * A native implementation: `build` gives the rule body for a request. With Redocly's `x-webhooks` facet the body also
 * runs on OpenAPI 3.0 `x-webhooks` (D-60, D-64). `docs` is the rule's page under Redocly's documentation.
 */
export const implementation = <S>(
  id: string,
  docs: string | null,
  build: (request: NativeRuleRequest) => RuleBody<S>,
  defaults: Readonly<Record<string, unknown>> = {},
): NativeRuleImplementation => ({
  profiles: BOTH,
  defaults,
  pins: {},
  create: (request) => {
    const body = build(request) as RuleBody
    return irRule(id, docs, request, hasVendorFacet(request, "x-webhooks") ? withXWebhooks(body) : body)
  },
})

export const isRedocly = (request: NativeRuleRequest): boolean => request.profile === "redocly"

/** The message of the request's profile: Redocly's text, or fast-lint's (`docs/rule-messages.md`). */
export const worded = (request: NativeRuleRequest, redocly: string, native: string): string =>
  isRedocly(request) ? redocly : native

/** The rule checks the facet: the request names it, or names no facet of the rule (`null`). */
export const facetOn = (request: NativeRuleRequest, facet: string): boolean =>
  request.facets.includes(facet) || request.facets.includes(null)

export const option = (request: NativeRuleRequest, name: string): unknown => getProp(request.options, name)

export const stringsOption = (request: NativeRuleRequest, name: string): readonly string[] | undefined => {
  const value = option(request, name)
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : undefined
}

/** One step of a local `$ref`: the value its pointer names in the bundle. */
export const refTarget = (root: unknown, ref: string | undefined): unknown =>
  ref?.startsWith("#") === true ? getPath(root, fromPointer(ref)) : undefined

type Resolved = { value: unknown; path: JsonPath } | undefined

/** Resolutions per document and reference object (every reference of a chain shares its chain's end). */
const resolutions = new WeakMap<object, WeakMap<object, Resolved>>()

const resolutionsOf = (root: unknown): WeakMap<object, Resolved> => {
  /* v8 ignore next -- a document root is an object */
  if (!isObjectLike(root)) return new WeakMap()
  let memo = resolutions.get(root)
  if (memo === undefined) {
    memo = new WeakMap()
    resolutions.set(root, memo)
  }
  return memo
}

/**
 * The target of a local `$ref` in the bundle, following chains; undefined when it does not resolve. Memoized per
 * document for every reference of the chain, so resolving each reference of a long chain stays linear.
 */
export const resolveRef = (root: unknown, value: unknown): Resolved => {
  const memo = resolutionsOf(root)
  let current = value
  let path: JsonPath | undefined
  const seen = new Set<object>()
  let found: Resolved
  for (let ref = getString(current, "$ref"); ; ref = getString(current, "$ref")) {
    if (ref === undefined) {
      found = { value: current, path: path ?? [] }
      break
    }
    // a string `$ref` member: the current value is an object
    /* v8 ignore next -- getString found a member, so the value is an object */
    if (!isObjectLike(current)) break
    const object = current
    if (memo.has(object)) {
      found = memo.get(object)
      break
    }
    if (seen.has(object) || !ref.startsWith("#")) break
    seen.add(object)
    path = fromPointer(ref)
    current = getPath(root, path)
    if (current === undefined) break
  }
  for (const object of seen) memo.set(object, found)
  return found
}

/** The value itself, or the target of its `$ref` (Redocly's `resolve(node).node`). */
export const resolved = (root: unknown, value: unknown): unknown =>
  getString(value, "$ref") === undefined ? value : resolveRef(root, value)?.value

/**
 * The reference node a node was reached through (Redocly's `rawLocation` differs from its `location`): the parent holds
 * a `$ref` and the node is not written below it. The engine's `referencedFrom`, for nodes of any model.
 */
export const referencedFrom = (node: ModelNode): ModelNode | undefined => {
  const parent = node.parent()
  if (parent === undefined || getString(parent.value, "$ref") === undefined) return undefined
  return isPathPrefix(parent.path, node.path) ? undefined : parent
}

/** Redocly's `rawLocation`: the referencing site of a node reached through `$ref`, else the node. */
export const rawNode = (node: ModelNode): ModelNode => referencedFrom(node) ?? node

/** Redocly's `key`: the key at the referencing site (a path item `$ref`'d from `paths` has its path as key). */
export const siteKey = (node: ModelNode): string | number | undefined => rawNode(node).key

/** The OpenAPI version section of the document: `oas2`, `oas3_0`, `oas3_1`, `oas3_2`; undefined otherwise. */
export const oasVersion = (root: unknown): string | undefined => {
  if (getString(root, "swagger") !== undefined) return "oas2"
  const match = /^3\.(\d+)/.exec(getString(root, "openapi") ?? "")
  if (match === null) return undefined
  const minor = Number(match[1])
  return minor === 0 ? "oas3_0" : minor === 1 ? "oas3_1" : "oas3_2"
}

/** The members of an object value (none for anything else). */
export const keysOf = (value: unknown): string[] => (isObject(value) ? Object.keys(value) : [])

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace", "query"]

/** The operations of a path item value: its method members and OpenAPI 3.2 `additionalOperations`. */
export const pathItemOperations = (value: unknown, path: JsonPath): { value: unknown; path: JsonPath }[] => [
  ...METHODS.filter((method) => isObject(getProp(value, method))).map((method) => ({
    value: getProp(value, method),
    path: [...path, method],
  })),
  ...keysOf(getProp(value, "additionalOperations")).map((name) => ({
    value: getProp(getProp(value, "additionalOperations"), name),
    path: [...path, "additionalOperations", name],
  })),
]

/** A place in a file: its source and the pointer (`#/...`) as Redocly writes it. */
export interface Place {
  readonly source: string
  readonly pointer: string
}

/** POSIX `resolve(dirname(from), to)`. */
const resolveFile = (from: string, to: string): string => {
  if (to === "") return from
  const parts = (to.startsWith("/") ? to : `${from.slice(0, from.lastIndexOf("/") + 1)}${to}`).split("/")
  const out: string[] = []
  for (const part of parts) {
    if (part === "..") out.pop()
    else if (part !== ".") out.push(part)
  }
  return out.join("/")
}

/** Where a written `$ref` points: its file resolved against the file it is written in, and its fragment. */
export const refPlace = (source: string, ref: string): Place => {
  const hash = ref.indexOf("#")
  const file = hash < 0 ? ref : ref.slice(0, hash)
  const fragment = hash < 0 ? "" : ref.slice(hash + 1)
  return { source: resolveFile(source, file), pointer: fragment === "" || fragment === "/" ? "#/" : `#${fragment}` }
}

const unescapeSegment = (segment: string): string => {
  const text = segment.replaceAll("~1", "/").replaceAll("~0", "~")
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** The path of a place's pointer. */
export const placePath = (place: Place): JsonPath =>
  place.pointer === "#/" ? [] : place.pointer.slice(2).split("/").map(unescapeSegment)

/**
 * Redocly's `location` of a node whose content bundling inlined from another file (a whole-file `$ref` at a path
 * item): the file and pointer the `$ref` names. Undefined where the node is written in the bundle as it is.
 */
export const inlinedPlace = (
  node: ModelNode,
  context: NativeRuleContext,
): { source: string; path: JsonPath } | undefined => {
  if (referencedFrom(node) !== undefined) return undefined
  const written = context.writtenRef?.(node)
  if (written === undefined) return undefined
  const place = refPlace(written.source ?? "", written.ref)
  return { source: place.source, path: placePath(place) }
}

/** A value as a JavaScript template string prints it (Redocly's messages interpolate values as written). */
export const printed = (value: unknown): string =>
  // oxlint-disable-next-line typescript/no-base-to-string -- the message prints the value as Redocly's template does
  String(value)

/** A value with where it is defined: a `$ref` followed; undefined when the `$ref` does not resolve. */
export const located = (root: unknown, value: unknown, at: JsonPath): { value: unknown; path: JsonPath } | undefined =>
  getString(value, "$ref") === undefined ? { value, path: at } : resolveRef(root, value)

/** The document's `asyncapi` major version starts with `major` (`2.`, `3.`). */
export const asyncApiMajor = (root: unknown, major: string): boolean =>
  getString(root, "asyncapi")?.startsWith(major) === true
