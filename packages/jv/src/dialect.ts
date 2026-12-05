// Spectral's dialect selection: `detectDialect` of @stoplight/spectral-formats (from `$schema`) and the Ajv
// instance the `schema` function picks for a dialect name.

import { isPlainObject } from "@fast-lint/core"
import type { Instance } from "./meta-schemas.ts"
import type { DialectName } from "./types.ts"

const SCHEMA_DRAFT = /^https?:\/\/json-schema.org\/(?:draft-0([467])|draft\/(20(?:19-09|20-12)))\/(?:hyper-)?schema#?$/

/** spectral-formats' `extractDraftVersion`: `draft4`, `draft6`, `draft7`, `draft2019-09`, `draft2020-12` or null. */
export const extractDraftVersion = (uri: string): string | null => {
  const match = SCHEMA_DRAFT.exec(uri)
  return match === null ? null : `draft${match.slice(1).join("")}`
}

/** spectral-formats' `detectDialect`: the draft named by a JSON Schema's `$schema`, or null. */
export const detectDialect = (schema: unknown): string | null => {
  if (!isPlainObject(schema)) return null
  const uri = schema["$schema"]
  return typeof uri === "string" && uri.includes("//json-schema.org/") ? extractDraftVersion(uri) : null
}

/** The `schema` function's dialect: the option, or `detectDialect` for `auto`/none, defaulting to `draft7`. */
export const resolveDialect = (option: DialectName | undefined, schema: unknown): string =>
  (option === undefined || option === "auto" ? detectDialect(schema) : option) ?? "draft7"

/** The Ajv instance Spectral uses for a dialect: draft 6 and 7 (and anything else) use the default instance. */
export const instanceOf = (dialect: string): Instance["name"] => {
  if (dialect === "draft4" || dialect === "draft2019-09" || dialect === "draft2020-12") return dialect
  return "auto"
}
