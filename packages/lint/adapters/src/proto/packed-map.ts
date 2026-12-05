// A ProtoAPI source map in a form that crosses threads cheaply: the pointers joined into one string, the spans in an
// Int32Array and an open-addressing hash table over the pointers. A structured clone of the record form of a large
// module (a million entries) takes longer than building the module's chunk; this form is a string copy and two
// transferred buffers, and is looked up in place.

import { itemAt } from "@aspec/lint-core"
import type { Location as ProtoLocation, SourceMap } from "protoapi"

export interface PackedSourceMap {
  /** The pointers, each followed by "\n". */
  readonly keys: string
  /** Start offset of each pointer in `keys`, plus the end: `count + 1` items. */
  readonly offsets: Int32Array<ArrayBuffer>
  /** Per entry: file index, start line, start column, end line, end column. */
  readonly spans: Int32Array<ArrayBuffer>
  readonly files: readonly string[]
  /** Slot → entry index + 1 (0 = empty); its length is a power of two. */
  readonly table: Int32Array<ArrayBuffer>
}

const SPAN = 5

/** FNV-1a over the UTF-16 code units. */
const hashOf = (text: string): number => {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return hash >>> 0
}

const tableFor = (pointers: readonly string[]): Int32Array<ArrayBuffer> => {
  let size = 2
  while (size < pointers.length * 2) size *= 2
  const table = new Int32Array(size)
  const mask = size - 1
  pointers.forEach((pointer, index) => {
    let slot = hashOf(pointer) & mask
    while (itemAt(table, slot) !== 0) slot = (slot + 1) & mask
    table[slot] = index + 1
  })
  return table
}

/** Packs source-map entries (the first entry of a pointer wins). */
export const packSourceMap = (entries: Iterable<readonly [string, ProtoLocation]>): PackedSourceMap => {
  const unique = new Map<string, ProtoLocation>()
  for (const [pointer, location] of entries) if (!unique.has(pointer)) unique.set(pointer, location)
  const files: string[] = []
  const fileIndex = new Map<string, number>()
  const spans = new Int32Array(unique.size * SPAN)
  const offsets = new Int32Array(unique.size + 1)
  let offset = 0
  let i = 0
  for (const [pointer, location] of unique) {
    let file = fileIndex.get(location.file)
    if (file === undefined) {
      file = files.push(location.file) - 1
      fileIndex.set(location.file, file)
    }
    spans.set([file, location.start.line, location.start.column, location.end.line, location.end.column], i * SPAN)
    offsets[i++] = offset
    offset += pointer.length + 1
  }
  offsets[i] = offset
  const pointers = [...unique.keys()]
  return { keys: pointers.map((pointer) => `${pointer}\n`).join(""), offsets, spans, files, table: tableFor(pointers) }
}

const locationAt = (map: PackedSourceMap, index: number): ProtoLocation => {
  const at = index * SPAN
  const span = map.spans
  return {
    file: itemAt(map.files, itemAt(span, at)),
    start: { line: itemAt(span, at + 1), column: itemAt(span, at + 2) },
    end: { line: itemAt(span, at + 3), column: itemAt(span, at + 4) },
  }
}

const find = (map: PackedSourceMap, pointer: string, hash: number): ProtoLocation | undefined => {
  const mask = map.table.length - 1
  for (let slot = hash & mask; ; slot = (slot + 1) & mask) {
    const index = itemAt(map.table, slot) - 1
    if (index < 0) return undefined
    const start = itemAt(map.offsets, index)
    if (itemAt(map.offsets, index + 1) - start - 1 === pointer.length && map.keys.startsWith(pointer, start))
      return locationAt(map, index)
  }
}

/** The location of a pointer in the first map that has it, or undefined. */
export const lookupPacked = (maps: readonly PackedSourceMap[], pointer: string): ProtoLocation | undefined => {
  const hash = hashOf(pointer)
  for (const map of maps) {
    const found = find(map, pointer, hash)
    if (found !== undefined) return found
  }
  return undefined
}

/** Every entry of packed maps as one record (earlier maps win). */
export const unpackSourceMaps = (maps: readonly PackedSourceMap[]): SourceMap => {
  const out: SourceMap = {}
  for (const map of maps) {
    for (let index = 0; index < map.offsets.length - 1; index++) {
      const pointer = map.keys.slice(itemAt(map.offsets, index), itemAt(map.offsets, index + 1) - 1)
      if (!Object.hasOwn(out, pointer)) out[pointer] = locationAt(map, index)
    }
  }
  return out
}
