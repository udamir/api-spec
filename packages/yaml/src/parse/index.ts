// `parse`: YAML text to plain JS data (YAML 1.2), without a tree and without a depth limit. Throws a
// `YamlSyntaxError` (a stable code, the span, a message ending with the line and column) at the first error.

import { createParser } from "../scanner/parser.ts"
import { compose } from "./compose.ts"
import { DUPLICATE_ERROR, DUPLICATE_FIRST, DUPLICATE_LAST } from "./members.ts"

/** How `parse` reads YAML. */
export interface ParseOptions {
  /**
   * The types of plain scalars: `'core'` (YAML 1.2: `null`, `true`, `1`, `0x1F`, `1.5e3`, `.inf` …) or `'yaml-1.1'`
   * (also `yes`, `on`, `0b101`, `010` octal, `1_000`, `1:30`). Default: `'yaml-1.1'` for a document with
   * `%YAML 1.1`, else `'core'`.
   */
  readonly schema?: "core" | "yaml-1.1" | undefined
  /** Merge keys: a plain `<<` key merges a mapping (or a sequence of mappings) in. Default: on for `'yaml-1.1'`. */
  readonly merge?: boolean | undefined
  /**
   * A key defined twice in a mapping: `'error'` throws (default), `'first'` keeps the first value, `'last'` the
   * last.
   */
  readonly duplicateKeys?: "error" | "first" | "last" | undefined
}

const DUPLICATES = { error: DUPLICATE_ERROR, first: DUPLICATE_FIRST, last: DUPLICATE_LAST } as const

/**
 * Reads YAML text as data, as `JSON.parse` reads JSON: mappings are plain objects (a `__proto__` key is an own
 * property), sequences arrays; an alias is the anchored value itself (the same object, a cycle for a recursive
 * alias), so aliases cost nothing and need no limit. One document: a second one is an error, an empty text is `null`.
 *
 * @throws `YamlSyntaxError` at the first error: invalid YAML, a duplicate key (by `duplicateKeys`), an undefined
 * alias, a collection as a key, a merge of a value that is not a mapping, a second document.
 */
export function parse(text: string, options?: ParseOptions & { readonly all?: false | undefined }): unknown
/**
 * Reads every document of a YAML stream as data (`all: true`): one value per document, as the one-document form
 * reads it; anchors belong to their document.
 *
 * @throws `YamlSyntaxError` at the first error.
 */
export function parse(text: string, options: ParseOptions & { readonly all: true }): unknown[]
/** Reads one document, or every document's data as an array when `all` is true. */
export function parse(text: string, options?: ParseOptions & { readonly all?: boolean | undefined }): unknown
export function parse(text: string, options?: ParseOptions & { readonly all?: boolean | undefined }): unknown {
  const all = options?.all === true
  const schema = options?.schema
  const documents = compose(createParser(text), {
    v11: schema === undefined ? undefined : schema === "yaml-1.1",
    merge: options?.merge,
    duplicates: DUPLICATES[options?.duplicateKeys ?? "error"],
    all,
  })
  return all ? documents : documents.length === 0 ? null : documents[0]
}
