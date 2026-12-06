// `parseDocument`: a YAML document read with its problems and positions; it never throws on its input. The data is
// what `parse` reads; the errors and warnings carry stable codes and spans; `locate` gives the span of any node by
// its path. With `jsonModel: true` it is aspec's CLI's strict read: yaml 2's typing of the core schema, conflict
// markers first, and a warning for everything the JSON data model cannot hold.

/* oxlint-disable typescript/no-unsafe-type-assertion -- table rows are read below `size`, path segments by index */
import { DUPLICATE_ERROR, DUPLICATE_FIRST, DUPLICATE_LAST } from "../parse/members.ts"
import type { ParseOptions } from "../parse/index.ts"
import { LineIndex, type Span } from "../scanner/error.ts"
import { comments as commentSpans, createParser } from "../scanner/parser.ts"
import { placeComments, type Path, type YamlComment } from "./comments.ts"
import type { ComposeSettings } from "./base.ts"
import { DocumentComposer } from "./composer.ts"
import { finish, MESSAGES, type YamlIssue } from "./issues.ts"
import type { NodeTable } from "./table.ts"

export type { Path, YamlComment, YamlIssue }

/** How `parseDocument` reads YAML: `parse`'s options, and the JSON model. */
export interface DocumentOptions extends ParseOptions {
  /**
   * Read the document as JSON data, as aspec's CLI does: plain scalars and core tags typed as yaml 2 types them,
   * an alias is null, and what JSON cannot hold is a warning: `alias`, `anchor`, `tag` (outside the core schema),
   * `non-string-key` (the key is its text), `complex-key` (the member is dropped), `non-finite-number` (null),
   * `inexact-integer`, `too-deep` (nesting deeper than 256 levels: null). Lines that are merge-conflict markers are
   * `conflict-marker` errors, found before the YAML is read. Default: false.
   */
  readonly jsonModel?: boolean | undefined
  /** Collect the comments with the places they belong to (`YamlDocument.comments`). Default: false. */
  readonly comments?: boolean | undefined
}

/** A YAML document read by `parseDocument`. */
export interface YamlDocument {
  /** The data of the first document (null when it has a syntax error). */
  readonly data: unknown
  /** Syntax errors (the first one ends the document), `extra-document`, and by the options `duplicate-key` and others. */
  readonly errors: readonly YamlIssue[]
  /** `duplicate-key` under `'first'` and `'last'`, `unknown-tag`, and the JSON model's warnings, in text order. */
  readonly warnings: readonly YamlIssue[]
  /** With `comments: true`, every comment of the document at its place, in text order; else none. */
  readonly comments: readonly YamlComment[]
  /**
   * The span of the node at `path` (undefined when there is none): from its content (after its anchor and tag) to
   * its end, a block collection to the end of its last entry. A key without a value spans the key; an empty value is
   * an empty span where the value would be. With `key: true`, the span of a member's key.
   */
  locate(path: Path, options?: { readonly key?: boolean | undefined }): Span | undefined
}

const DUPLICATES = { error: DUPLICATE_ERROR, first: DUPLICATE_FIRST, last: DUPLICATE_LAST } as const

/** Where nodes are: the node table of the first document, its root row, the text's line index. */
class Locator {
  readonly table: NodeTable
  readonly root: number
  readonly lines: LineIndex

  constructor(table: NodeTable, root: number, lines: LineIndex) {
    this.table = table
    this.root = root
    this.lines = lines
  }

  locate(path: Path, key: boolean): Span | undefined {
    const table = this.table
    let row = this.root
    for (let i = 0; i < path.length && row !== -1; i++) row = table.child(row, path[i] as string | number)
    if (row === -1) return undefined
    if (!key) return this.lines.span(table.start[row] as number, table.end[row] as number)
    const start = table.keyStart[row] as number
    return start === -1 ? undefined : this.lines.span(start, table.keyEnd[row] as number)
  }
}

class Document implements YamlDocument {
  readonly data: unknown
  readonly errors: readonly YamlIssue[]
  readonly warnings: readonly YamlIssue[]
  readonly comments: readonly YamlComment[]
  readonly #locator: Locator

  constructor(data: unknown, issues: ReturnType<typeof finish>, comments: readonly YamlComment[], locator: Locator) {
    this.data = data
    this.errors = issues.errors
    this.warnings = issues.warnings
    this.comments = comments
    this.#locator = locator
  }

  locate(path: Path, options?: { readonly key?: boolean | undefined }): Span | undefined {
    return this.#locator.locate(path, options?.key === true)
  }
}

/** The composer's settings from the options. */
const settings = (options: DocumentOptions | undefined): ComposeSettings => {
  const schema = options?.schema
  return {
    strict: options?.jsonModel === true,
    v11: schema === undefined ? undefined : schema === "yaml-1.1",
    merge: options?.merge,
    duplicates: DUPLICATES[options?.duplicateKeys ?? "error"],
  }
}

/** Reads one YAML document with its problems and positions; never throws on its input. */
export function parseDocument(text: string, options?: DocumentOptions): YamlDocument {
  const lines = new LineIndex(text)
  const comments = options?.comments === true
  const parser = createParser(text, { comments })
  const c = new DocumentComposer(parser, settings(options))
  const markers = c.settings.strict ? conflictMarkers(text) : []
  if (markers.length > 0) {
    const errors = markers.map((at): YamlIssue => conflict(at, lines))
    return new Document(null, { errors, warnings: [] }, [], new Locator(c.table, -1, lines))
  }
  c.run()
  const table = c.table
  const size = c.extraRow === -1 ? table.size : c.extraRow
  const rows = { text, table, root: c.rootRow, size, marker: c.marker, until: c.until }
  const notes = comments ? placeComments(rows, commentSpans(parser)) : []
  return new Document(c.data, finish(c.issues, table, lines), notes, new Locator(table, c.rootRow, lines))
}

const MARKER = /^(?:<{7}|={7}|>{7}|\|{7})(?: |$)/
const MAYBE_MARKER = /^(?:<{7}|={7}|>{7}|\|{7})/m

/** The offsets of the lines (split at `\n`, as git writes them) that are merge-conflict markers. */
const conflictMarkers = (text: string): number[] => {
  if (!MAYBE_MARKER.test(text)) return []
  const found: number[] = []
  let at = 0
  for (const line of text.split("\n")) {
    if (MARKER.test(line)) found.push(at)
    at += line.length + 1
  }
  return found
}

const conflict = (at: number, lines: LineIndex): YamlIssue => ({
  code: "conflict-marker",
  message: MESSAGES["conflict-marker"] as string,
  span: lines.span(at, at + 7),
})
