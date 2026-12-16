// Folder `parse/`: `parse`: events to plain JS data, with scalar typing by schema, tags, keys and merge keys.
// `parse`: YAML text to plain JS data (YAML 1.2), without a tree and without a depth limit. Throws a
// `YamlSyntaxError` (a stable code, the span, a message ending with the line and column) at the first error.

import { textOf } from "../scanner/input/decode.ts"
import { createParser } from "../scanner/events/parser.ts"
import { compose } from "./compose.ts"
import { DUPLICATE_ERROR, DUPLICATE_FIRST, DUPLICATE_LAST } from "./members.ts"
import { CORE, FAILSAFE, JSON_SCHEMA, YAML_11 } from "./schema.ts"

/** How `parse` reads YAML. */
export interface ParseOptions {
  /**
   * How plain scalars are typed and which tags are known: `'core'` (YAML 1.2's recommended schema: `null`, `true`,
   * `1`, `0x1F`, `0o17`, `1.5e3`, `.inf` …), `'json'` (only `null`, `true`, `false` and JSON numbers; any other plain
   * scalar is an error), `'failsafe'` (every scalar is a string) or `'yaml-1.1'` (the core schema and `yes`, `on`,
   * `0b101`, `010` octal, `1_000`, `1:30`). Default: `'yaml-1.1'` for a document with `%YAML 1.1`, else `'core'`.
   */
  readonly schema?: "core" | "json" | "failsafe" | "yaml-1.1" | undefined
  /** Merge keys: a plain `<<` key merges a mapping (or a sequence of mappings) in. Default: on for `'yaml-1.1'`. */
  readonly merge?: boolean | undefined
  /**
   * A key defined twice in a mapping: `'error'` throws (default), `'first'` keeps the first value, `'last'` the
   * last.
   */
  readonly duplicateKeys?: "error" | "first" | "last" | undefined
  /**
   * Read every mapping as a `Map` whose keys keep their values: numbers, booleans, null, and sequences and mappings
   * (a collection as a key, which a plain object cannot hold). Keys are equal as YAML compares nodes (collections by
   * content). Default: false (plain objects with string keys).
   */
  readonly maps?: boolean | undefined
}

/** The input: YAML text, or its bytes in UTF-8, UTF-16 or UTF-32 (by the byte order mark, else the null bytes). */
export type YamlInput = string | Uint8Array

const DUPLICATES = { error: DUPLICATE_ERROR, first: DUPLICATE_FIRST, last: DUPLICATE_LAST } as const
const SCHEMAS = { core: CORE, json: JSON_SCHEMA, failsafe: FAILSAFE, "yaml-1.1": YAML_11 } as const

/** The schema option as the composers take it (undefined: by the document's `%YAML` version). */
export const schemaOption = (options: ParseOptions | undefined): number | undefined => {
  const schema = options?.schema
  return schema === undefined ? undefined : SCHEMAS[schema]
}

/** The duplicate-key option as the composers take it. */
export const duplicatesOption = (options: ParseOptions | undefined): number =>
  DUPLICATES[options?.duplicateKeys ?? "error"]

/**
 * Reads YAML as data, as `JSON.parse` reads JSON: mappings are plain objects (a `__proto__` key is an own property;
 * `Map`s with `maps: true`), sequences arrays; an alias is the anchored value itself (the same object, a cycle for a
 * recursive alias), so aliases cost nothing and need no limit. One document: a second one is an error, an empty
 * stream is `null`.
 *
 * @throws `YamlSyntaxError` at the first error: invalid YAML, a duplicate key (by `duplicateKeys`), an undefined
 * alias, a collection as a key (without `maps`), a merge of a value that is not a mapping, a value that does not fit
 * its tag, a second document.
 */
export function parse(input: YamlInput, options?: ParseOptions & { readonly all?: false | undefined }): unknown
/**
 * Reads every document of a YAML stream as data (`all: true`): one value per document, as the one-document form
 * reads it; anchors and `%TAG` handles belong to their document.
 *
 * @throws `YamlSyntaxError` at the first error.
 */
export function parse(input: YamlInput, options: ParseOptions & { readonly all: true }): unknown[]
/** Reads one document, or every document's data as an array when `all` is true. */
export function parse(input: YamlInput, options?: ParseOptions & { readonly all?: boolean | undefined }): unknown
export function parse(input: YamlInput, options?: ParseOptions & { readonly all?: boolean | undefined }): unknown {
  const all = options?.all === true
  const documents = compose(createParser(textOf(input)), {
    schema: schemaOption(options),
    merge: options?.merge,
    duplicates: duplicatesOption(options),
    all,
    maps: options?.maps === true,
  })
  return all ? documents : documents.length === 0 ? null : documents[0]
}
