// `parseDocument`'s composer: events straight to the data and the node table, with the spans aspec's CLI reports (a
// node starts after its properties, a block collection ends at its last entry's line end) and the JSON model's warnings
// in the CLI's order. Collections are frames on an explicit stack, so depth costs no call stack. The first error ends
// the document; a second document is an error spanning its root.

/* oxlint-disable typescript/no-unsafe-type-assertion -- an end event has an open frame; a tagged event has a tag */
import {
  ALIAS_EVENT,
  BLOCK_STYLE,
  DOCUMENT_END_EVENT,
  DOCUMENT_START_EVENT,
  MAPPING_END_EVENT,
  MAPPING_START_EVENT,
  SCALAR_EVENT,
  SEQUENCE_END_EVENT,
  SEQUENCE_START_EVENT,
} from "../scanner/events/state.ts"
import { YamlSyntaxError } from "../scanner/input/syntax-error.ts"
import { nextEvent } from "../scanner/events/parser.ts"
import { LITERAL } from "../scanner/tokens/queue.ts"
import { RESOLVE, schemaOf, YAML_11, type Resolve } from "../parse/schema.ts"
import { ComposerBase, isEmpty } from "./composer-base.ts"
import {
  attachedEnd,
  blockScalarEnd,
  hasComment,
  keepsComments,
  lineEnd,
  loneDocumentEnd,
  skipBlanks,
} from "./node-ends.ts"
import { ROLE_KEY, ROLE_MERGE, TAIL_AT, TAIL_EMPTY, TAIL_KEY, TAIL_LINE, type Frame } from "./frame.ts"
import { Composer } from "../parse/compose.ts"
import { isKnownTag, MAP_TAG, SEQ_TAG } from "../parse/tags.ts"
import { aliasKey, complexKey, contentStart, keyScalar, mapCollectionKey } from "./keys.ts"
import { ALIAS, BLOCK, BLOCK_SCALAR, EMPTY, NO_VALUE, SEQUENCE } from "./node-table.ts"
import { bare, looseValue, strictScalar } from "./values.ts"

const COLON = 0x3a
/** Sequences tagged as ordered maps or pairs (YAML 1.1 types), which the JSON model reads as nulls. */
const PAIRS: ReadonlySet<string> = new Set(["tag:yaml.org,2002:omap", "tag:yaml.org,2002:pairs"])
const OPEN_BRACE = 0x7b
const OPEN_BRACKET = 0x5b

/** Records what the last entry of the open collection `f` was and where it ends. */
const tail = (f: Frame | undefined, kind: number, end: number): void => {
  if (f === undefined) return
  f.tail = kind
  f.tailEnd = end
}

/**
 * How a closed block collection ends for its parent: as an empty value when its own last entry was one (what
 * follows an empty value belongs to that value, at any depth), else where it says.
 */
const tailOf = (f: Frame): number => (f.tail === TAIL_EMPTY ? TAIL_EMPTY : TAIL_AT)

export class DocumentComposer extends ComposerBase {
  documents = 0
  /**
   * With `maps`, a collection key being read: its data is composed by `parse`'s composer (a key has no row: paths
   * do not reach into it), with the depth of its open collections and the end of its last event.
   */
  key: Composer | undefined = undefined
  /** The first document's `%YAML` version. */
  version: string | undefined = undefined
  keyDepth = 0
  keyStart = 0
  keyEnd = 0

  /** A collection key starts (`maps`): its events go to a composer of its own until it ends. */
  startKey(map: boolean): void {
    const p = this.p
    const settings = this.settings
    const key = new Composer(p, {
      schema: this.schema,
      merge: this.merges,
      duplicates: settings.duplicates,
      all: true,
      maps: true,
    })
    key.schema = this.schema
    key.resolve = this.resolve
    key.merges = this.merges
    key.anchors = this.anchors ??= new Map()
    this.key = key
    this.keyDepth = 0
    this.keyStart = this.keyEnd = p.start
    this.keyEvent(key, map ? MAPPING_START_EVENT : SEQUENCE_START_EVENT)
  }

  /** An event of a collection key; at its end, the key's member begins. */
  keyEvent(key: Composer, kind: number): void {
    const p = this.p
    this.keyEnd = Math.max(this.keyEnd, p.end)
    if (kind === SCALAR_EVENT) key.scalar()
    else if (kind === ALIAS_EVENT) key.alias()
    else if (kind === MAPPING_START_EVENT || kind === SEQUENCE_START_EVENT) {
      this.keyDepth++
      key.open(kind === MAPPING_START_EVENT ? new Map() : [], kind === MAPPING_START_EVENT)
    } else {
      key.close()
      if (--this.keyDepth > 0) return
      this.key = undefined
      const f = this.f as Frame
      f.keyStart = this.keyStart
      f.keyEnd = this.keyEnd
      mapCollectionKey(this, f, key.root)
    }
  }
  /** The last offset `column` was asked for and the start of its line. */
  columnAt = 0
  lineAt = 0
  /** The end of the first document's `---` (-1: a bare document), and where the first document ends. */
  marker = -1
  until = Number.MAX_SAFE_INTEGER

  /** Composes the text; stops at the first error or after a second document. */
  run(): void {
    const p = this.p
    try {
      for (let kind = nextEvent(p); kind !== 0; kind = nextEvent(p)) if (!this.event(kind)) break
      if (this.documents === 0) this.loneEnd(0)
    } catch (error) {
      /* v8 ignore next -- only syntax errors are thrown on input */
      if (!(error instanceof YamlSyntaxError)) throw error
      this.failed(error)
    }
    this.warnings()
  }

  /**
   * The first document's warnings from the parser (a newer `%YAML` version, a reserved directive, a flow
   * collection's end read at its block's indentation), and in a YAML 1.1 document the characters YAML 1.1 reads as
   * line breaks (NEL, LS, PS: content in YAML 1.2, which reads it). Not in the JSON model, which reports what aspec's
   * CLI reports.
   */
  warnings(): void {
    if (this.settings.strict) return
    const until = this.until
    for (const w of this.p.warnings) {
      if (w.start < until) this.issues.push({ ...w, warning: true, row: -1, related: undefined })
    }
    for (const at of this.p.s.looseFlowEnds ?? []) if (at < until) this.issueAt("flow-indentation", true, at, at + 1)
    if (this.version === "1.1" || this.version === "1.0") this.lineBreaks11(Math.min(until, this.text.length))
  }

  /** In a YAML 1.1 document (to `end`): a warning for each character YAML 1.1 reads as a line break. */
  lineBreaks11(end: number): void {
    for (let at = this.docEnd; at < end; at++) {
      const code = this.text.charCodeAt(at)
      if (code === 0x85 || code === 0x2028 || code === 0x2029) this.issueAt("yaml-1.1-line-break", true, at, at + 1)
    }
  }

  /** Handles an event; false when composing is done. */
  event(kind: number): boolean {
    if (this.key !== undefined) this.keyEvent(this.key, kind)
    else if (kind === SCALAR_EVENT) this.scalar()
    else if (kind === MAPPING_START_EVENT) this.open(true)
    else if (kind === MAPPING_END_EVENT || kind === SEQUENCE_END_EVENT) this.close()
    else if (kind === SEQUENCE_START_EVENT) this.open(false)
    else if (kind === ALIAS_EVENT) this.alias()
    else if (kind === DOCUMENT_START_EVENT) this.startDocument()
    else if (kind === DOCUMENT_END_EVENT) return this.endDocument()
    return true
  }

  /** A syntax error: the document has no data; in a second document, only that document is reported. */
  failed(error: YamlSyntaxError): void {
    if (this.extra) {
      this.extraDocument()
      return
    }
    this.data = null
    this.issues.push({
      code: error.code,
      message: bare(error),
      warning: false,
      row: -1,
      start: error.span.start,
      end: error.span.end,
      related: undefined,
    })
  }

  startDocument(): void {
    const p = this.p
    if (this.documents === 0 && this.loneEnd(0) !== -1) this.documents = 1
    if (this.documents++ === 1) this.extra = true
    else this.marker = p.explicit ? p.end : -1
    this.docEnd = p.end
    if (!this.extra) this.version = p.version
    this.schema = schemaOf(this.settings.schema, p.version)
    this.resolve = RESOLVE[this.schema] as Resolve
    this.merges = this.settings.merge ?? this.schema === YAML_11
    this.anchors = this.anchorRows = undefined
  }

  endDocument(): boolean {
    const p = this.p
    if (!this.extra) this.until = p.explicit ? p.end : p.start
    if (!this.extra && !(p.explicit && this.loneEnd(lineEnd(this.text, p.end)) !== -1)) return true
    this.extraDocument()
    return false
  }

  /**
   * A document end marker `...` with only blank and comment lines before it from `from`: an empty document
   * is read there. Adds that document's root (the first, or the second) and gives its offset; else -1.
   */
  loneEnd(from: number): number {
    const at = loneDocumentEnd(this.text, from)
    if (at === -1) return -1
    if (this.documents > 0) this.extra = true
    this.begin(undefined, at, at)
    return at
  }

  /** The `extra-document` error on the second document's root (or its start). */
  extraDocument(): void {
    if (this.extraRow === -1) this.issueAt("extra-document", false, this.docEnd, this.docEnd)
    else this.issue("extra-document", false, this.extraRow)
  }

  scalar(): void {
    const f = this.f
    if (f !== undefined && f.map && !f.keyed) return keyScalar(this, f)
    const p = this.p
    if (isEmpty(p)) return this.empty(f)
    const start = contentStart(this)
    if (p.style < LITERAL) {
      this.value(f, start, p.end)
      return tail(f, TAIL_LINE, p.end)
    }
    const end = blockScalarEnd(this.text, start, p.end, p.valueText === "")
    const row = this.value(f, start, end)
    if (row !== -1) this.table.mark(row, BLOCK_SCALAR)
    tail(f, TAIL_AT, end)
  }

  /** An empty value: after its properties (or its indicator) and the blanks; a key without `:` has no value. */
  empty(f: Frame | undefined): void {
    const p = this.p
    const props = Math.max(p.anchorEnd, p.tagEnd)
    if (f !== undefined && f.map && props === -1 && this.text.charCodeAt(p.start - 1) !== COLON) return this.noValue(f)
    const at = skipBlanks(this.text, props !== -1 ? props : f === undefined ? this.docEnd : p.start)
    const row = this.value(f, at, at)
    if (row !== -1) this.table.mark(row, EMPTY)
    tail(f, TAIL_EMPTY, at)
  }

  /** A key without a value: the member is null, its value span is its key's. */
  noValue(f: Frame): void {
    const row = this.begin(f, f.keyStart, f.keyEnd)
    this.release(f)
    f.tail = f.keyTail !== -1 ? f.keyTail : f.keyStart === f.keyEnd ? TAIL_EMPTY : TAIL_KEY
    f.tailEnd = f.keyTail !== -1 ? f.keyOuter : f.keyEnd
    if (row === -1) return
    this.table.mark(row, NO_VALUE)
    this.place(f, null)
  }

  /** A scalar value at `start`, `end`; its row (-1: not kept). */
  value(f: Frame | undefined, start: number, end: number): number {
    const row = this.begin(f, start, end)
    this.release(f)
    if (row === -1 || this.extra) return row
    if (this.settings.strict) {
      this.place(f, strictScalar(this, row, f === undefined ? 0 : f.depth + 1))
      return row
    }
    const value = looseValue(this, start, end)
    if (this.p.anchorStart !== -1) this.anchor(value, row)
    this.place(f, value)
    return row
  }

  alias(): void {
    const f = this.f
    if (f !== undefined && f.map && !f.keyed) return aliasKey(this, f)
    const p = this.p
    const row = this.begin(f, p.start, p.end)
    this.release(f)
    tail(f, TAIL_LINE, p.end)
    if (row === -1 || this.extra) return
    this.table.mark(row, ALIAS)
    if (this.settings.strict) {
      this.issue("alias", true, row)
      return this.place(f, null)
    }
    this.aliasValue(f, row)
  }

  /** An alias's value: the anchored value itself; an `undefined-alias` error (null) when there is none. */
  aliasValue(f: Frame | undefined, row: number): void {
    const name = this.p.anchor() as string
    const anchors = this.anchors
    if (anchors === undefined || !anchors.has(name)) {
      this.issue("undefined-alias", false, row)
      return this.place(f, null)
    }
    // An anchor inside a collection key (`maps`) has no row: paths do not continue through its aliases.
    const target = this.anchorRows?.get(name)
    if (target !== undefined) (this.table.targets ??= new Map()).set(row, target)
    this.place(f, anchors.get(name))
  }

  /**
   * The column of `at`: block collections start in text order, so the line start is carried forward from the last
   * one (compact collections nested on one line cost no rescan of it).
   */
  column(at: number): number {
    const text = this.text
    for (let i = this.columnAt; i < at; i++) {
      const code = text.charCodeAt(i)
      if (code === 0x0a || code === 0x0d) this.lineAt = i + 1
    }
    this.columnAt = at
    return at - this.lineAt
  }

  /** Where a collection's content starts: its first entry (block), its bracket, or a flow pair's key. */
  collectionStart(block: boolean): number {
    const p = this.p
    if (block) return p.end
    const open = this.text.charCodeAt(p.end - 1)
    return open === OPEN_BRACE || open === OPEN_BRACKET ? p.end - 1 : p.start
  }

  open(map: boolean): void {
    const f = this.f
    if (f !== undefined && f.map && !f.keyed) return this.collectionKey(f, map)
    const child = this.frame(map)
    const merging = f?.merging === true
    const row = this.begin(f, child.start, child.start)
    this.release(f)
    child.row = row
    child.quiet = row === -1 || this.extra
    if (row === -1) return
    this.table.mark(row, (map ? 0 : SEQUENCE) | (child.block ? BLOCK : 0))
    if (!this.extra) this.content(f, child, merging)
  }

  /** A collection as a key: composed with `maps`, else a `complex-key` issue and the member dropped. */
  collectionKey(f: Frame, map: boolean): void {
    if (this.maps && !f.quiet) this.startKey(map)
    else complexKey(this, f, this.frame(map))
  }

  /** The frame of the collection that starts: its start, a block collection's indentation, a flow pair. */
  frame(map: boolean): Frame {
    const block = this.p.style === BLOCK_STYLE
    const start = this.collectionStart(block)
    const child = this.push(map, block, start)
    if (block) child.indent = this.column(start)
    else child.pair = map && this.text.charCodeAt(this.p.end - 1) !== OPEN_BRACE
    return child
  }

  /** The JSON model's warnings of a collection; whether it nests too deep (its data is then null). */
  tooDeep(child: Frame, row: number): boolean {
    if (!child.map && PAIRS.has(this.p.tag as string)) child.nulls = true
    this.props(row)
    if (child.depth <= this.settings.maxDepth) return false
    this.issue("too-deep", true, row)
    child.quiet = true
    return true
  }

  /** A collection's tag as `parse` reads it: a scalar tag (or the other kind's) is an error, an unknown one a warning. */
  collectionTag(map: boolean, row: number): void {
    const tag = this.p.tag as string
    if (!isKnownTag(tag, this.schema)) this.issue("unknown-tag", true, row)
    else if (tag !== "!" && tag !== (map ? MAP_TAG : SEQ_TAG)) this.issue("invalid-tagged-value", false, row)
  }

  /** A new mapping's data. */
  mapping(): Record<string, unknown> | Map<unknown, unknown> {
    return this.maps ? new Map() : {}
  }

  /** A kept collection's warnings (JSON model), data and anchor. */
  content(f: Frame | undefined, child: Frame, merging: boolean): void {
    const row = child.row
    if (this.settings.strict) {
      if (this.tooDeep(child, row)) return this.place(f, null)
    } else if (this.p.tag !== undefined) this.collectionTag(child.map, row)
    child.data = child.map ? this.mapping() : []
    if (merging && f !== undefined) {
      f.merging = false
      child.role = ROLE_MERGE
    } else this.place(f, child.data)
    if (!this.settings.strict && this.p.anchorStart !== -1) this.anchor(child.data, row)
  }

  close(): void {
    const f = this.f as Frame
    const p = this.p
    const end = f.block ? this.blockEnd(f) : f.pair ? f.tailEnd : p.end
    const kept = f.block && f.tail !== TAIL_EMPTY && this.keeps(f, end, p.start)
    if (f.row !== -1) {
      this.table.start[f.row] = f.start
      this.table.end[f.row] = end
    }
    const issue = this.issues[f.issue]
    if (issue !== undefined) {
      issue.start = f.start
      issue.end = end
    }
    this.pop()
    this.closed(f, end, kept ? p.start : end)
  }

  /** A closed collection in its parent: a complex key's span, a merge, the parent's last entry. */
  closed(f: Frame, end: number, outer: number): void {
    const g = this.f
    if (g === undefined) return
    if (f.role === ROLE_KEY) {
      g.entries++
      g.keyed = g.skip = true
      g.keyStart = f.start
      g.keyEnd = end
      g.keyTail = f.block ? tailOf(f) : -1
      g.keyOuter = outer
      return
    }
    if (f.role === ROLE_MERGE) this.mergeIn(g, f.data)
    g.tail = f.block ? tailOf(f) : TAIL_LINE
    g.tailEnd = f.block ? outer : end
  }

  /**
   * Whether a block collection keeps the lines after its last entry (to `next`, the next token): they are
   * kept in a collection that is a key, else only when a comment among them is indented as deep as the collection.
   */
  keeps(f: Frame, end: number, next: number): boolean {
    return f.role === ROLE_KEY ? end < next : keepsComments(this.text, end, next, f.indent)
  }

  /** Where a block collection ends: its last entry's end, by what that entry was. */
  blockEnd(f: Frame): number {
    const text = this.text
    const kind = f.tail
    if (kind === TAIL_LINE) return attachedEnd(text, lineEnd(text, f.tailEnd), f.indent)
    if (kind === TAIL_AT) return f.tailEnd
    const at = this.p.start
    return kind === TAIL_KEY || hasComment(text, f.tailEnd, at) ? at : f.tailEnd
  }
}
