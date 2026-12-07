// The `$ref` as written (design 13 F4). Bundling rewrites external references to bundle pointers and replaces inlined
// and aliased references by their content; the text as written stays in the file the referencing site is in.

import { getPath, getString, type JsonPath, type ParsedDocument, type WrittenReference } from "@api-spec/lint-core"

/** The `$ref` written at `path` of a document, or undefined when the node there holds none. */
export const writtenRefIn = (document: ParsedDocument | undefined, path: JsonPath): WrittenReference | undefined => {
  if (document === undefined) return undefined
  const ref = getString(getPath(document.data, path), "$ref")
  return ref === undefined ? undefined : { source: document.source, path, ref }
}
