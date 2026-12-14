// Reproduces which values Spectral 6.17.1's `oasExample` function (spectral-rulesets 1.23.1) validates, and the API
// side it validates them for; written from its observed output and the tests. A media type, parameter or header gives
// its `example`, else its `examples` (OpenAPI 2.0: every member; 3.x: the `value` of each Example Object that has no
// `externalValue`); a schema gives `example`, `default` and, in OpenAPI 2.0, `x-example`. Members are read as
// JavaScript reads them (`in`, inherited members included).

import { isObjectLike, type JsonPath, type Segment } from "../base.ts"
import type { Scope } from "../types.ts"
import { read } from "./json.ts"

/** The options of `oasExample`. */
export interface ExampleOptions {
  /** The OpenAPI major version the rule is for (the request and response paths of the scope). */
  readonly oasVersion?: 2 | 3
  /** The member of the target holding the schema (`schema`, or `$` for the target itself). */
  readonly schemaField?: string
  /** `media`: a media type or parameter (its `example`/`examples`); `schema`: a schema (`example`, `default`, …). */
  readonly type?: "media" | "schema"
}

/** One value to validate and where it is. */
export interface ValidationItem {
  readonly value: unknown
  readonly path: Segment[]
}

/** A path prefix; `null` matches any segment. */
type Prefix = readonly (string | null)[]

const V3_REQUEST: readonly Prefix[] = [
  ["components", "requestBodies"],
  ["paths", null, null, "requestBody"],
]
const V3_RESPONSE: readonly Prefix[] = [
  ["components", "responses"],
  ["paths", null, null, "responses"],
]
const V2_RESPONSE: readonly Prefix[] = [["responses"], ["paths", null, null, "responses"]]

const startsWith = (path: JsonPath, prefix: Prefix): boolean => {
  if (path.length < prefix.length) return false
  for (let i = 0; i < prefix.length; i++) {
    const expected = prefix[i]
    if (expected !== null && expected !== path[i]) return false
  }
  return true
}

const under = (path: JsonPath, prefixes: readonly Prefix[]): boolean =>
  prefixes.some((prefix) => startsWith(path, prefix))

/** The rule's OpenAPI version; the functions that need it throw without it. */
export const versionOf = (options: ExampleOptions): 2 | 3 => {
  const version = options.oasVersion
  if (version === undefined) throw new TypeError("oasExample needs the oasVersion option")
  return version
}

/**
 * The memo key of a path: which of the request and response prefixes of both versions it lies under (`q`: a 3.x
 * request, `r`: a 2.0 response, `s`: a 3.x response). Two paths with the same key have the same scope for any options.
 */
export const scopeKey = (path: JsonPath): string =>
  (under(path, V3_REQUEST) ? "q" : "") + (under(path, V2_RESPONSE) ? "r" : "") + (under(path, V3_RESPONSE) ? "s" : "")

/** The API side of a media item at `path` (readOnly members are not required in requests, writeOnly in responses). */
export const scopeOf = (options: ExampleOptions, path: JsonPath): Scope => {
  if (options.type !== "media") return null
  if (versionOf(options) === 2) return under(path, V2_RESPONSE) ? "response" : null
  if (under(path, V3_REQUEST)) return "request"
  return under(path, V3_RESPONSE) ? "response" : null
}

const SCHEMA_FIELDS: Readonly<Record<2 | 3, readonly string[]>> = {
  2: ["example", "x-example", "default"],
  3: ["example", "default"],
}

/** A schema's own example values: `example`, (2.0) `x-example`, `default`, in that order. */
export const schemaItems = (options: ExampleOptions, target: object, path: JsonPath): ValidationItem[] => {
  const items: ValidationItem[] = []
  for (const field of SCHEMA_FIELDS[versionOf(options)])
    if (field in target) items.push({ value: read(target, field), path: [...path, field] })
  return items
}

/** OpenAPI 2.0: every member of `examples` (a map of media types to values). */
const examples2 = (target: object, path: JsonPath): ValidationItem[] => {
  if (!("examples" in target)) return []
  const examples = read(target, "examples")
  if (!isObjectLike(examples)) return []
  return Object.keys(examples).map((key) => ({ value: read(examples, key), path: [...path, "examples", key] }))
}

/** OpenAPI 3.x: `example`, else the `value` of each Example Object of `examples` without an `externalValue`. */
const examples3 = (target: object, path: JsonPath): ValidationItem[] => {
  if ("example" in target) return [{ value: read(target, "example"), path: [...path, "example"] }]
  if (!("examples" in target)) return []
  const examples = read(target, "examples")
  if (!isObjectLike(examples)) return []
  const items: ValidationItem[] = []
  for (const key of Object.keys(examples)) {
    const example = read(examples, key)
    if (isObjectLike(example) && !("externalValue" in example))
      items.push({ value: read(example, "value"), path: [...path, "examples", key, "value"] })
  }
  return items
}

/** The example values of a media type, parameter or header. */
export const mediaItems = (options: ExampleOptions, target: object, path: JsonPath): ValidationItem[] =>
  versionOf(options) === 2 ? examples2(target, path) : examples3(target, path)
