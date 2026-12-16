// Folder `document/`: `parseDocument`: the composer of data, node table, spans, issues and comments.
// `parseDocument`: a YAML document read with its problems and positions; it never throws on its input. The data is what
// `parse` reads; the errors and warnings carry stable codes and spans; `locate` gives the span of any node by its path.
// With `jsonModel: true` it is aspec's CLI's strict read: the YAML 1.2 core schema's typing, conflict markers first,
// and a warning for everything the JSON data model cannot hold.

/* oxlint-disable typescript/no-unsafe-type-assertion -- table rows are read below `size`, path segments by index */
import { DUPLICATE_ERROR } from "../parse/members.ts"
import { duplicatesOption, schemaOption, type ParseOptions, type YamlInput } from "../parse/index.ts"
import { textOf } from "../scanner/input/decode.ts"
import { LineIndex, YamlSyntaxError, type Span } from "../scanner/input/syntax-error.ts"
import { comments as commentSpans, createParser } from "../scanner/events/parser.ts"
import { commentTargets, placeComments, type Path, type Placed, type Rows, type YamlComment } from "./comments.ts"
import { MAX_DEPTH, type ComposeSettings } from "./composer-base.ts"
import { DocumentComposer } from "./composer.ts"
import { finish, MESSAGES, type YamlIssue } from "./issues.ts"
import { NodeTable } from "./node-table.ts"
import { bare } from "./values.ts"

export type { Path, YamlComment, YamlIssue }

/** How `parseDocument` reads YAML: `parse`'s options, and the JSON model. */
export interface DocumentOptions extends ParseOptions {
  /**
   * Read the document as JSON data, as aspec's CLI does: plain scalars and core tags typed by the YAML 1.2 core schema,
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
  /**
   * The tag of the node at `path` as resolved (undefined when it has none, or there is no node): a URI such as
   * `tag:yaml.org,2002:str`, a local tag such as `!ref`, `!` for the non-specific tag. A verbatim tag is as written;
   * through an alias, the anchored node's. The data keeps a node with a tag the schema does not know as it is written,
   * so with its tag the application has the whole node.
   */
  tag(path: Path): string | undefined
}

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

  /** The row at `path`, or -1. */
  find(path: Path): number {
    const table = this.table
    let row = this.root
    for (let i = 0; i < path.length && row !== -1; i++) row = table.child(row, path[i] as string | number)
    return row
  }

  tag(path: Path): string | undefined {
    const row = this.find(path)
    const table = this.table
    return row === -1 ? undefined : table.tags?.get(table.targets?.get(row) ?? row)
  }

  locate(path: Path, key: boolean): Span | undefined {
    const table = this.table
    const row = this.find(path)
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

  tag(path: Path): string | undefined {
    return this.#locator.tag(path)
  }
}

/** The composer's settings from the options. */
const settings = (options: DocumentOptions | undefined): ComposeSettings => ({
  strict: options?.jsonModel === true,
  schema: schemaOption(options),
  maps: options?.maps === true,
  merge: options?.merge,
  duplicates: duplicatesOption(options),
  maxDepth: MAX_DEPTH,
})

/** Reads one YAML document with its problems and positions; never throws on its input. */
export function parseDocument(input: YamlInput, options?: DocumentOptions): YamlDocument {
  let text: string
  try {
    text = textOf(input)
  } catch (error) {
    /* v8 ignore next -- decoding throws only syntax errors */
    if (!(error instanceof YamlSyntaxError)) throw error
    const issue = { code: error.code, message: bare(error), span: error.span }
    return new Document(
      null,
      { errors: [issue], warnings: [] },
      [],
      new Locator(new NodeTable(), -1, new LineIndex("")),
    )
  }
  const lines = new LineIndex(text)
  const comments = options?.comments === true
  const c = composed(text, settings(options), comments, lines)
  if (c.markers !== undefined) return new Document(null, c.markers, [], new Locator(c.table, -1, lines))
  const notes = comments ? placeComments(c.rows, c.spans) : []
  return new Document(c.data, c.issues, notes, new Locator(c.table, c.rows.root, lines))
}

/** A composed first document: its data, issues, table rows and comment spans (`markers`: conflict markers only). */
interface Composed {
  readonly data: unknown
  readonly issues: ReturnType<typeof finish>
  readonly markers: ReturnType<typeof finish> | undefined
  readonly table: NodeTable
  readonly rows: Rows
  readonly spans: readonly number[]
}

const composed = (text: string, how: ComposeSettings, comments: boolean, lines: LineIndex): Composed => {
  const parser = createParser(text, { comments })
  const c = new DocumentComposer(parser, how)
  const markers = how.strict ? conflictMarkers(text) : []
  const table = c.table
  if (markers.length > 0) {
    const errors = markers.map((at): YamlIssue => conflict(at, lines))
    const issues = { errors, warnings: [] }
    const rows = { text, table, root: -1, size: 0, marker: -1, until: 0 }
    return { data: null, issues, markers: issues, table, rows, spans: [] }
  }
  c.run()
  const size = c.extraRow === -1 ? table.size : c.extraRow
  const rows = { text, table, root: c.rootRow, size, marker: c.marker, until: c.until }
  const spans = comments ? commentSpans(parser) : []
  const issues = finish(c.issues, table, lines)
  // the parser's warnings (directives, YAML 1.1 line breaks) are found apart from the others: in text order with them
  if (c.p.warnings.length > 0 || c.version === "1.1" || c.version === "1.0") {
    issues.warnings.sort((a, b) => a.span.start - b.span.start)
  }
  return { data: c.data, issues, markers: undefined, table, rows, spans }
}

/** What `patch` edits: a strict read (the JSON model, duplicate keys refused) at any depth, with its comments. */
export interface Edited {
  readonly data: unknown
  /** Every error and warning: `patch` edits only a text that is JSON data as it is written. */
  readonly issues: readonly YamlIssue[]
  readonly rows: Rows
  readonly comments: readonly Placed[]
}

/** Reads a text for `patch`. */
export const readForPatch = (text: string): Edited => {
  const strict = {
    strict: true,
    schema: undefined,
    maps: false,
    merge: undefined,
    duplicates: DUPLICATE_ERROR,
    maxDepth: Infinity,
  }
  const c = composed(text, strict, true, new LineIndex(text))
  const issues = [...c.issues.errors, ...c.issues.warnings]
  const comments = issues.length === 0 ? commentTargets(c.rows, c.spans) : []
  return { data: c.data, issues, rows: c.rows, comments }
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
