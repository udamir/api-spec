// Shared support of the native API rules (C4b): the request's profile, facets and options, references in the bundle
// (Redocly's `resolve`), the operations of a path item and the places of written `$ref`s (files and pointers).

import { fromPointer, getPath, getProp, getString, isObject, isObjectLike, type JsonPath } from "../../../core/index.ts"
import type { NativeRuleRequest } from "./types.ts"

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
