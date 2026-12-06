// The values oasExample validates (`getMediaValidationItems`, `getSchemaValidationItems`) and its request/response
// relaxation (`isMediaRequest`, `isMediaResponse`).

import { isObjectLike, type JsonPath, type Segment } from "../base.ts"
import type { Scope } from "../types.ts"
import { read } from "./json.ts"

/** The options of Spectral's `oasExample` function. */
export interface ExampleOptions {
  /** The OpenAPI major version the rule is for (the request and response paths of the scope). */
  readonly oasVersion?: 2 | 3
  /** The member of the target holding the schema (`schema`, or `$` for the target itself). */
  readonly schemaField?: string
  /** `media`: a media type or parameter (its `example`/`examples`); `schema`: a schema (`example`, `default`, …). */
  readonly type?: "media" | "schema"
}

export interface ValidationItem {
  readonly value: unknown
  readonly path: Segment[]
}

interface MediaField {
  readonly field: string
  readonly multiple: boolean
  readonly keyed: boolean
}

const MEDIA_FIELDS: Readonly<Record<2 | 3, readonly MediaField[]>> = {
  2: [{ field: "examples", multiple: true, keyed: false }],
  3: [
    { field: "example", multiple: false, keyed: false },
    { field: "examples", multiple: true, keyed: true },
  ],
}

const SCHEMA_FIELDS: Readonly<Record<2 | 3, readonly string[]>> = {
  2: ["example", "x-example", "default"],
  3: ["example", "default"],
}

const REQUEST_PATHS: Readonly<Record<2 | 3, readonly JsonPath[]>> = {
  2: [],
  3: [
    ["components", "requestBodies"],
    ["paths", "*", "*", "requestBody"],
  ],
}

const RESPONSE_PATHS: Readonly<Record<2 | 3, readonly JsonPath[]>> = {
  2: [["responses"], ["paths", "*", "*", "responses"]],
  3: [
    ["components", "responses"],
    ["paths", "*", "*", "responses"],
  ],
}

/** The OpenAPI version option; Spectral fails on a missing one. */
export const versionOf = (options: ExampleOptions): 2 | 3 => {
  if (options.oasVersion === undefined) throw new TypeError("oasExample needs the oasVersion option")
  return options.oasVersion
}

const isSubpath = (path: JsonPath, prefixes: readonly JsonPath[]): boolean =>
  prefixes.some((prefix) => prefix.every((segment, i) => segment === "*" || segment === path[i]))

/**
 * oasExample's `memoKey`: the request and response prefixes of both OpenAPI versions the path is under, which decide
 * the scope; every other input of its results is the target, the options and paths below `context.path`.
 */
export const scopeKey = (path: JsonPath): string =>
  `${isSubpath(path, REQUEST_PATHS[3]) ? "q" : ""}${isSubpath(path, RESPONSE_PATHS[2]) ? "r" : ""}${
    isSubpath(path, RESPONSE_PATHS[3]) ? "s" : ""
  }`

/** Request (readOnly relaxed), response (writeOnly relaxed) or neither. */
export const scopeOf = (options: ExampleOptions, path: JsonPath): Scope => {
  if (options.type !== "media") return null
  const version = versionOf(options)
  if (isSubpath(path, REQUEST_PATHS[version])) return "request"
  return isSubpath(path, RESPONSE_PATHS[version]) ? "response" : null
}

export const schemaItems = (options: ExampleOptions, target: object, path: JsonPath): ValidationItem[] =>
  SCHEMA_FIELDS[versionOf(options)]
    .filter((field) => field in target)
    .map((field) => ({ value: read(target, field), path: [...path, field] }))

const examples = (version: 2 | 3, media: MediaField, value: object, path: JsonPath): ValidationItem[] => {
  const items: ValidationItem[] = []
  for (const key of Object.keys(value)) {
    const example = read(value, key)
    const keyed = media.keyed && isObjectLike(example)
    if (version === 3 && media.keyed && (!keyed || "externalValue" in example)) continue
    items.push({
      value: keyed ? read(example, "value") : example,
      path: media.keyed ? [...path, media.field, key, "value"] : [...path, media.field, key],
    })
  }
  return items
}

/** The first media field present decides: one `example`, or every member of `examples`. */
export const mediaItems = (options: ExampleOptions, target: object, path: JsonPath): ValidationItem[] => {
  const version = versionOf(options)
  for (const media of MEDIA_FIELDS[version]) {
    if (!(media.field in target)) continue
    const value = read(target, media.field)
    if (!media.multiple) return [{ value, path: [...path, media.field] }]
    if (isObjectLike(value)) return examples(version, media, value, path)
  }
  return []
}
