// The JSON Schema dialect a schema of a document is written in: OpenAPI 2.0 and 3.0 schemas are extended subsets of
// draft 4 (checked against the draft 4 meta-schema), OpenAPI 3.1+ schemas use the document's `jsonSchemaDialect`
// (default: the OpenAPI dialect, which extends 2020-12), AsyncAPI schemas extend draft 7; a schema's own `$schema`
// (OpenAPI 3.1+, AsyncAPI) names another. A dialect the meta-schemas do not cover is not checked.

import type { DialectName } from "@api-spec/jv"
import { getProp } from "../../../core/index.ts"

/** A dialect the meta-schema check knows: its validator name, meta-schema URI and how messages name it. */
export interface Dialect {
  readonly name: Exclude<DialectName, "auto">
  readonly uri: string
  readonly label: string
}

const DRAFT4: Dialect = { name: "draft4", uri: "http://json-schema.org/draft-04/schema#", label: "draft-04" }
const DRAFT6: Dialect = { name: "draft6", uri: "http://json-schema.org/draft-06/schema#", label: "draft-06" }
const DRAFT7: Dialect = { name: "draft7", uri: "http://json-schema.org/draft-07/schema#", label: "draft-07" }
const DRAFT2019: Dialect = {
  name: "draft2019-09",
  uri: "https://json-schema.org/draft/2019-09/schema",
  label: "2019-09",
}
const DRAFT2020: Dialect = {
  name: "draft2020-12",
  uri: "https://json-schema.org/draft/2020-12/schema",
  label: "2020-12",
}

/** The dialects by the URI that names them (without a trailing `#`). */
const BY_URI: ReadonlyMap<string, Dialect> = new Map([
  ["http://json-schema.org/draft-04/schema", DRAFT4],
  ["http://json-schema.org/draft-06/schema", DRAFT6],
  ["http://json-schema.org/draft-07/schema", DRAFT7],
  ["https://json-schema.org/draft/2019-09/schema", DRAFT2019],
  ["https://json-schema.org/draft/2020-12/schema", DRAFT2020],
  ["https://spec.openapis.org/oas/3.1/dialect/base", DRAFT2020],
  ["https://spec.openapis.org/oas/3.2/dialect/base", DRAFT2020],
])

/** The dialect a URI names; undefined for one the check does not know. */
export const dialectOf = (uri: unknown): Dialect | undefined =>
  typeof uri === "string" ? BY_URI.get(uri.replace(/#$/, "")) : undefined

/** The dialect of the document's schemas without their own `$schema`; undefined when it is not known. */
export const documentDialect = (root: unknown, version: string): Dialect | undefined => {
  if (version === "oas2" || version === "oas3_0") return DRAFT4
  if (version === "async2" || version === "async3") return DRAFT7
  const declared = getProp(root, "jsonSchemaDialect")
  return declared === undefined ? DRAFT2020 : dialectOf(declared)
}

/** True when a schema's own `$schema` is read (the dialect allows it to name another one). */
export const readsOwnDialect = (version: string): boolean => version !== "oas2" && version !== "oas3_0"
