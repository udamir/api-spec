// The state of `parseDocument`'s composer and what every node needs: its row in the node table (only for nodes the
// data keeps), its place in the data, the JSON model's property warnings, anchors, and the issues found so far.

/* oxlint-disable typescript/no-unsafe-type-assertion -- a frame's data is an array or a mapping by `map` */
import type { EventState } from "../scanner/events/state.ts"
import { PLAIN } from "../scanner/tokens/queue.ts"
import { KeyEquality } from "../parse/equal.ts"
import { merge, mergeSources, store, type Mapping } from "../parse/members.ts"
import { resolveCore, type Resolve } from "../parse/schema.ts"
import { Frame } from "./frame.ts"
import { MESSAGES, type PendingIssue } from "./issues.ts"
import { CORE_TAGS } from "./json-model.ts"
import { NodeTable } from "./node-table.ts"

/** Whether the scalar event in `p` is an empty node (nothing, or only properties). */
export const isEmpty = (p: EventState): boolean =>
  p.style === PLAIN && p.valueStart === p.valueEnd && p.valueText === undefined

/** Nesting deeper than this is `too-deep` in the JSON model (aspec's CLI's limit). */
export const MAX_DEPTH = 256

/**
 * How the composer reads: the JSON model, the schema (undefined: by `%YAML`), merge keys, the duplicate policy,
 * mappings as `Map`s (outside the JSON model).
 */
export interface ComposeSettings {
  readonly strict: boolean
  readonly schema: number | undefined
  readonly maps: boolean
  readonly merge: boolean | undefined
  readonly duplicates: number
  /** Nesting deeper than this is `too-deep` in the JSON model (MAX_DEPTH; `patch` reads at any depth). */
  readonly maxDepth: number
}

export class ComposerBase {
  readonly p: EventState
  readonly text: string
  readonly settings: ComposeSettings
  readonly table = new NodeTable()
  readonly issues: PendingIssue[] = []
  readonly frames: Frame[] = []
  /** The open collection (undefined at the document level) and its level in `frames`. */
  f: Frame | undefined = undefined
  level = -1
  resolve: Resolve = resolveCore
  schema = 0
  merges = false
  /** Mappings are `Map`s (`maps`, outside the JSON model), keys compared by `equality`. */
  readonly maps: boolean
  readonly equality: KeyEquality | undefined
  data: unknown = null
  /** The root's row; in the second document (`extra`), that document's root row. */
  rootRow = -1
  extra = false
  extraRow = -1
  /** The end of the document start (`---`), where an empty root is. */
  docEnd = 0
  anchors: Map<string, unknown> | undefined = undefined
  anchorRows: Map<string, number> | undefined = undefined

  constructor(p: EventState, settings: ComposeSettings) {
    this.p = p
    this.text = p.text
    this.settings = settings
    this.maps = settings.maps && !settings.strict
    this.equality = this.maps ? new KeyEquality() : undefined
  }

  /** Records an issue on a row's span (read when the document is done); its index. */
  issue(code: string, warning: boolean, row: number): number {
    return (
      this.issues.push({
        code,
        message: MESSAGES[code] as string,
        warning,
        row,
        start: 0,
        end: 0,
        related: undefined,
      }) - 1
    )
  }

  /** Records an issue on `start`, `end`; its index. */
  issueAt(code: string, warning: boolean, start: number, end: number): number {
    return (
      this.issues.push({ code, message: MESSAGES[code] as string, warning, row: -1, start, end, related: undefined }) -
      1
    )
  }

  /** The JSON model's warnings for the event's anchor and tag, on `row` (or `start`, `end` when it is -1). */
  props(row: number, start = 0, end = start): void {
    const p = this.p
    if (p.anchorStart !== -1) this.propIssue("anchor", row, start, end)
    if (p.tag !== undefined && !CORE_TAGS.has(p.tag)) this.propIssue("tag", row, start, end)
  }

  propIssue(code: string, row: number, start: number, end: number): void {
    if (row === -1) this.issueAt(code, true, start, end)
    else this.issue(code, true, row)
  }

  /** Starts a node in the value role: its row, or -1 when the data does not keep it. */
  begin(f: Frame | undefined, start: number, end: number): number {
    const row = this.row(f, start, end)
    const tag = this.p.tag
    if (tag !== undefined && row !== -1) (this.table.tags ??= new Map()).set(row, tag)
    return row
  }

  /** The row of a node in the value role (`begin`); -1 when the data does not keep it. */
  row(f: Frame | undefined, start: number, end: number): number {
    const table = this.table
    if (f === undefined) {
      const row = table.add(start, end)
      if (this.extra) this.extraRow = row
      else this.rootRow = row
      return row
    }
    if (f.quiet || f.skip) return -1
    if (f.nulls) {
      ;(f.data as unknown[]).push(null)
      return -1
    }
    const row = table.add(start, end, f.row)
    if (f.last === -1) table.first[f.row] = row
    else table.next[f.last] = row
    f.last = row
    if (!f.map) return row
    if (this.maps) {
      table.keys[row] = f.label
      table.ids[row] = f.id
    } else table.keys[row] = f.key
    table.keyStart[row] = f.keyStart
    table.keyEnd[row] = f.keyEnd
    return row
  }

  /** The value of the pending member was read: the mapping waits for a key again. */
  release(f: Frame | undefined): void {
    if (f === undefined || !f.map) return
    f.keyed = false
    f.skip = false
  }

  /** Places a kept value: the root, a sequence item, a member, or a merge into the mapping. */
  place(f: Frame | undefined, value: unknown): void {
    if (f === undefined) {
      this.data = value
      return
    }
    if (!f.map) {
      ;(f.data as unknown[]).push(value)
      return
    }
    if (!f.merging) {
      if (f.drop) return
      if (this.maps) (f.data as Map<unknown, unknown>).set(f.mapKey, value)
      else store(f.data as Mapping, f.key, value)
      return
    }
    f.merging = false
    this.mergeIn(f, value)
  }

  /** Merges a `<<` value into the open mapping; an `invalid-merge` error when it is not mappings. */
  mergeIn(f: Frame, value: unknown): void {
    const merged = (f.merged ??= new Set())
    if (!(this.maps ? this.mergeMap(f, value, merged) : merge(f.data as Mapping, value, merged))) {
      this.issueAt("invalid-merge", false, f.keyStart, f.keyEnd)
    }
  }

  /** Merges `Map` sources into a `Map` mapping: the members whose keys (by equality) it does not have yet. */
  mergeMap(f: Frame, value: unknown, merged: Set<string>): boolean {
    const sources = mergeSources(value)
    if (sources === undefined) return false
    const map = f.data as Map<unknown, unknown>
    const ids = (f.ids ??= new Map())
    for (const source of sources) {
      for (const [key, member] of source) {
        const id = (this.equality as KeyEquality).id(key)
        if (ids.has(id)) continue
        ids.set(id, key)
        map.set(key, member)
        merged.add(id)
      }
    }
    return true
  }

  /** Records an anchor (outside the JSON model): its value and row. */
  anchor(value: unknown, row: number): void {
    const name = this.p.anchor() as string
    ;(this.anchors ??= new Map()).set(name, value)
    ;(this.anchorRows ??= new Map()).set(name, row)
  }

  /** Opens a collection's frame (pooled per level). */
  push(map: boolean, block: boolean, start: number): Frame {
    const level = ++this.level
    const frame = (this.frames[level] ??= new Frame())
    frame.reset(map, block, start, level)
    this.f = frame
    return frame
  }

  pop(): void {
    const level = --this.level
    this.f = level === -1 ? undefined : this.frames[level]
  }
}
