// The API types the native catalog covers, their catalog versions (the `version` of the kind trees) and the document
// formats a preset registers for them.

import type { Format } from "../../core/index.ts"
import { BUILTIN_TREES } from "../../kinds/index.ts"
import { aas2, aas3, arazzo1, graphapi, oas2, oas3, protoapi } from "../../model/index.ts"

/** The families of the native catalog, in the order rule pages list them. */
export const FAMILIES = ["openapi", "asyncapi", "arazzo", "graphapi", "protoapi"] as const

/** The catalog versions of each family: those of the built-in kind trees, and `graphapi` for GraphQL schemas. */
export const FAMILY_VERSIONS: Readonly<Record<string, readonly string[]>> = (() => {
  const versions: Record<string, string[]> = { graphapi: ["graphapi"] }
  for (const tree of BUILTIN_TREES.values()) {
    const list = (versions[tree.family] ??= [])
    if (!list.includes(tree.version)) list.push(tree.version)
  }
  return versions
})()

/** The formats a document of each family is detected as. */
const FAMILY_FORMATS: Readonly<Record<(typeof FAMILIES)[number], readonly Format[]>> = {
  openapi: [oas2, oas3],
  asyncapi: [aas2, aas3],
  arazzo: [arazzo1],
  graphapi: [graphapi],
  protoapi: [protoapi],
}

/** The formats of the families, each once, in the order of `FAMILIES`. */
export const formatsOf = (families: readonly string[]): readonly Format[] =>
  FAMILIES.filter((family) => families.includes(family)).flatMap((family) => FAMILY_FORMATS[family])
