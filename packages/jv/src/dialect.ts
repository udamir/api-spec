// Reproduces the behaviour of Spectral's dialect selection: `detectDialect` of @stoplight/spectral-formats (from
// `$schema`) and the Ajv instance the `schema` function picks for a dialect name. The dialects are the meta-schema
// URIs the JSON Schema project publishes (https://json-schema.org/specification-links): `http(s)://json-schema.org/`,
// the draft's path, then `schema` or `hyper-schema`, with an optional empty fragment.

import { isPlainObject } from "./base.ts"
import type { Instance } from "./meta-schemas.ts"
import type { DialectName } from "./types.ts"

/** The published draft paths and their dialect names. */
const DRAFTS: ReadonlyMap<string, string> = new Map([
  ["draft-04", "draft4"],
  ["draft-06", "draft6"],
  ["draft-07", "draft7"],
  ["draft/2019-09", "draft2019-09"],
  ["draft/2020-12", "draft2020-12"],
])

/** A meta-schema URI: the draft path between the host and the document name. Like spectral-formats, the dot of the
 * host matches any character. */
const META_SCHEMA_URI = /^https?:\/\/json-schema.org\/(draft-\d\d|draft\/\d{4}-\d\d)\/(?:hyper-)?schema#?$/

/** spectral-formats' `extractDraftVersion`: `draft4`, `draft6`, `draft7`, `draft2019-09`, `draft2020-12` or null. */
export const extractDraftVersion = (uri: string): string | null => {
  const path = META_SCHEMA_URI.exec(uri)?.[1]
  return path === undefined ? null : (DRAFTS.get(path) ?? null)
}

/** spectral-formats' `detectDialect`: the draft named by a JSON Schema's `$schema`, or null. */
export const detectDialect = (schema: unknown): string | null => {
  if (!isPlainObject(schema)) return null
  const uri = schema["$schema"]
  return typeof uri === "string" && uri.includes("//json-schema.org/") ? extractDraftVersion(uri) : null
}

/** The `schema` function's dialect: the option, or `detectDialect` for `auto`/none, defaulting to `fallback` (`draft7`). */
export const resolveDialect = (option: DialectName | undefined, schema: unknown, fallback = "draft7"): string =>
  (option === undefined || option === "auto" ? detectDialect(schema) : option) ?? fallback

/** The Ajv instance Spectral uses for a dialect: draft 6 and 7 (and anything else) use the default instance. */
export const instanceOf = (dialect: string): Instance["name"] => {
  if (dialect === "draft4" || dialect === "draft2019-09" || dialect === "draft2020-12") return dialect
  return "auto"
}
