// The official JSON Schemas of the AsyncAPI Specification (`@asyncapi/specs`, used unmodified), loaded on first use:
// the rule's `load` imports the package once, before the first AsyncAPI document is linted, and the rule then picks
// the schema of a document's version synchronously.

import { getObject, getProp } from "../../../core/index.ts"

/** The package's schema set: one draft-07 schema per specification version (`2.6.0`, `3.0.0`, …). */
type SchemaSet = Readonly<Record<string, unknown>>

let schemas: SchemaSet | undefined
let loading: Promise<void> | undefined

/** Imports the schema set once; undefined once it is loaded (nothing to await). */
export const loadSchemas = (): Promise<void> | undefined => {
  if (schemas !== undefined) return undefined
  loading ??= import("@asyncapi/specs").then((module: unknown) => {
    schemas = { ...getObject(getProp(module, "default"), "schemas") }
  })
  return loading
}

const VERSION = /^(\d+)\.(\d+)\./

/**
 * The schema of a document's `asyncapi` version: the schema of its major and minor version, else the newest of its
 * major version (whose `asyncapi` enum then reports the unknown version); undefined for another major version or
 * before the set is loaded.
 */
export const schemaOf = (version: unknown): unknown => {
  const match = typeof version === "string" ? VERSION.exec(version) : null
  if (schemas === undefined || match === null) return undefined
  const exact = schemas[`${match[1]}.${match[2]}.0`]
  if (exact !== undefined) return exact
  const major = Object.keys(schemas)
    .filter((key) => key.startsWith(`${match[1]}.`))
    .sort((a, b) => Number(a.split(".")[1]) - Number(b.split(".")[1]))
  const newest = major.at(-1)
  return newest === undefined ? undefined : schemas[newest]
}
