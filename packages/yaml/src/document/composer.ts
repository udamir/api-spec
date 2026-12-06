// `parseDocument`'s composer: events straight to the data and the node table, with the spans aspec's CLI reports
// (yaml 2's ranges: a node starts after its properties, a block collection ends at its last entry's line end) and the
// JSON model's warnings in the CLI's order. Collections are frames on an explicit stack, so depth costs no call
// stack. The first error ends the document; a second document is an error spanning its root.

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
} from "../scanner/event-state.ts"
import { YamlSyntaxError } from "../scanner/error.ts"
import { nextEvent } from "../scanner/parser.ts"
import { LITERAL } from "../scanner/tokens.ts"
import { resolve11, resolveCore } from "../parse/schema.ts"
import { ComposerBase, isEmpty } from "./base.ts"
import { attachedEnd, blockScalarEnd, hasComment, keepsComments, lineEnd, loneDocumentEnd, skipBlanks } from "./ends.ts"
import { ROLE_KEY, ROLE_MERGE, TAIL_AT, TAIL_EMPTY, TAIL_KEY, TAIL_LINE, type Frame } from "./frame.ts"
import { aliasKey, complexKey, contentStart, keyScalar } from "./keys.ts"
import { ALIAS, BLOCK, BLOCK_SCALAR, EMPTY, NO_VALUE, SEQUENCE } from "./table.ts"
import { bare, looseValue, strictScalar } from "./values.ts"

const COLON = 0x3a
/** Sequences yaml reads as lists of pairs, which aspec's CLI reads as nulls. */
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
 * How a closed block collection ends for its parent: as an empty value when its own last entry was one (yaml gives
 * what follows an empty value to that value, at any depth), else where it says.
 */
const tailOf = (f: Frame): number => (f.tail === TAIL_EMPTY ? TAIL_EMPTY : TAIL_AT)

export class DocumentComposer extends ComposerBase {
  documents = 0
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
      for (let kind = nextEvent(p); kind !== 0; kind = nextEvent(p)) if (!this.event(kind)) return
      if (this.documents === 0) this.loneEnd(0)
    } catch (error) {
      /* v8 ignore next -- only syntax errors are thrown on input */
      if (!(error instanceof YamlSyntaxError)) throw error
      this.failed(error)
    }
  }

  /** Handles an event; false when composing is done. */
  event(kind: number): boolean {
    if (kind === SCALAR_EVENT) this.scalar()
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
    const v11 = this.settings.v11 ?? (p.version === "1.1" || p.version === "1.0")
    this.v11 = v11
    this.resolve = v11 ? resolve11 : resolveCore
    this.merges = this.settings.merge ?? v11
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
   * A document end marker `...` with only blank and comment lines before it from `from`: yaml reads an empty
   * document there. Adds that document's root (the first, or the second) and gives its offset; else -1.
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
    const target = this.anchorRows?.get(name)
    if (target === undefined) {
      this.issue("undefined-alias", false, row)
      return this.place(f, null)
    }
    ;(this.table.targets ??= new Map()).set(row, target)
    this.place(f, this.anchors?.get(name))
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
    const child = this.frame(map)
    if (f !== undefined && f.map && !f.keyed) return complexKey(this, f, child)
    const merging = f?.merging === true
    const row = this.begin(f, child.start, child.start)
    this.release(f)
    child.row = row
    child.quiet = row === -1 || this.extra
    if (row === -1) return
    this.table.mark(row, (map ? 0 : SEQUENCE) | (child.block ? BLOCK : 0))
    if (!this.extra) this.content(f, child, merging)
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

  /** A kept collection's warnings (JSON model), data and anchor. */
  content(f: Frame | undefined, child: Frame, merging: boolean): void {
    const row = child.row
    if (this.settings.strict) {
      if (!child.map && PAIRS.has(this.p.tag as string)) child.nulls = true
      this.props(row)
      if (child.depth > this.settings.maxDepth) {
        this.issue("too-deep", true, row)
        child.quiet = true
        return this.place(f, null)
      }
    }
    child.data = child.map ? {} : []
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
   * Whether a block collection keeps the lines after its last entry (to `next`, the next token): yaml keeps them in
   * a collection that is a key, else only when a comment among them is indented as deep as the collection.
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
