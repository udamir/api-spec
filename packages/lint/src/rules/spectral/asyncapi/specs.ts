// AsyncAPI schema selection of spectral-rulesets (`utils/specs.ts`) over the caller's `@asyncapi/specs` schemas.

import type { Format } from "../../../core/index.ts"
import { aas2_0, aas2_1, aas2_2, aas2_3, aas2_4, aas2_5, aas2_6, aas3, aas3_0, aas3_1 } from "../../../model/index.ts"

/** `@asyncapi/specs`' `schemas`: the AsyncAPI JSON Schema of each version (`"2.6.0"`, `"3.0.0"`, ...). */
export type AsyncApiSpecs = Readonly<Record<string, object>>

export interface SchemaSelection {
  readonly version: string
  /** A 3.x document of a version the specs do not know: the latest 3.x schema with a looser `asyncapi` check. */
  readonly fallback: boolean
}

const KNOWN: readonly (readonly [Format, string])[] = [
  [aas3_1, "3.1.0"],
  [aas3_0, "3.0.0"],
  [aas2_6, "2.6.0"],
  [aas2_5, "2.5.0"],
  [aas2_4, "2.4.0"],
  [aas2_3, "2.3.0"],
  [aas2_2, "2.2.0"],
  [aas2_1, "2.1.0"],
  [aas2_0, "2.0.0"],
]

/** The schema version for the document's formats, or `undefined` for a non-AsyncAPI document. */
export const selectAsyncApiSchema = (
  specs: AsyncApiSpecs,
  formats: ReadonlySet<Format>,
): SchemaSelection | undefined => {
  for (const [format, version] of KNOWN) if (formats.has(format)) return { version, fallback: false }
  if (!formats.has(aas3)) return undefined
  const latest = Object.keys(specs)
    .filter((version) => version.startsWith("3."))
    .at(-1)
  return latest === undefined ? undefined : { version: latest, fallback: true }
}

/** A JSON copy of the schema of `version` (Spectral's `getCopyOfSchema`). */
export const copyOfSchema = (specs: AsyncApiSpecs, version: string): Record<string, unknown> => {
  const schema = Object.hasOwn(specs, version) ? specs[version] : undefined
  const copy: unknown = JSON.parse(JSON.stringify(schema ?? {}))
  const out: Record<string, unknown> = {}
  return Object.assign(out, copy)
}

/** Deletes the JSON Schema meta-schemas the specs embed (Ajv knows them). */
export const withoutMetaSchemas = (definitions: unknown): void => {
  if (typeof definitions !== "object" || definitions === null) return
  Reflect.deleteProperty(definitions, "http://json-schema.org/draft-07/schema")
  Reflect.deleteProperty(definitions, "http://json-schema.org/draft-04/schema")
}
