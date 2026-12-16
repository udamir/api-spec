// The data composer: events straight to plain JS values, without a tree. Collections are created at their start
// event and placed in their parent at once (an anchored collection is the same object wherever it is aliased, also
// inside itself: a recursive alias is a real cycle); nesting lives on explicit stacks, so depth costs no call stack.
// Mappings are plain objects with string keys, or with `maps` every mapping is a `Map` whose keys keep their values:
// typed scalars and collections (a collection as a key is placed when it ends).

/* oxlint-disable typescript/no-unsafe-type-assertion -- the open container is an array or a mapping by `map` */
import {
  ALIAS_EVENT,
  DOCUMENT_END_EVENT,
  DOCUMENT_START_EVENT,
  MAPPING_END_EVENT,
  MAPPING_START_EVENT,
  SCALAR_EVENT,
  SEQUENCE_END_EVENT,
  SEQUENCE_START_EVENT,
  type EventState,
} from "../scanner/events/state.ts"
import { nextEvent } from "../scanner/events/parser.ts"
import { PLAIN } from "../scanner/tokens/queue.ts"
import { KeyEquality } from "./equal.ts"
import { DUPLICATE_ERROR, DUPLICATE_LAST, merge, mergeSources, store, type Mapping } from "./members.ts"
import { keyOf, plainKey, RESOLVE, resolveCore, schemaOf, YAML_11, type Resolve, type Scalar } from "./schema.ts"
import { collectionTag, plainValue, scalarValue } from "./tags.ts"

type Container = unknown[] | Mapping | Map<unknown, unknown>

/** The composer's settings: the schema (`undefined`: by the document's `%YAML` version), merge keys, duplicates. */
export interface ComposeSettings {
  readonly schema: number | undefined
  readonly merge: boolean | undefined
  readonly duplicates: number
  /** Every document (else a second one is an error). */
  readonly all: boolean
  /** Mappings are `Map`s with typed and collection keys. */
  readonly maps: boolean
}

/** Bits of a saved frame: the container is a mapping; the child that saved it merges into it; it is a key. */
const MAP = 1
const MERGE_CHILD = 2
const KEY_CHILD = 4

export class Composer {
  readonly p: EventState
  readonly settings: ComposeSettings
  readonly maps: boolean
  resolve: Resolve = resolveCore
  schema = 0
  merges = false
  /** The open container (undefined at the document level) and whether it is a mapping. */
  node: Container | undefined = undefined
  map = false
  /**
   * In a mapping: the pending key (undefined: a key comes next; a YAML key is never undefined), its span, whether it
   * is a merge key `<<`.
   */
  key: unknown = undefined
  keyStart = 0
  keyEnd = 0
  merging = false
  /** The keys a merge added to the open mapping (a later key replaces them). */
  merged: Set<unknown> | undefined = undefined
  /** With `maps`: the open mapping's collection keys by id, and the equality of keys. */
  ids: Map<string, unknown> | undefined = undefined
  readonly equality: KeyEquality | undefined
  anchors: Map<string, unknown> | undefined = undefined
  root: unknown = null
  readonly documents: unknown[] = []
  /** The saved frames of the open containers' parents. */
  readonly nodes: (Container | undefined)[] = []
  readonly flags: number[] = []
  readonly mergedSets: (Set<unknown> | undefined)[] = []
  readonly idMaps: (Map<string, unknown> | undefined)[] = []
  /** The `<<` key spans of children that merge into their parent, the key spans of children that are keys. */
  readonly mergeSpans: number[] = []

  constructor(p: EventState, settings: ComposeSettings) {
    this.p = p
    this.settings = settings
    this.maps = settings.maps
    this.equality = settings.maps ? new KeyEquality() : undefined
  }

  /** A scalar event. */
  scalar(): void {
    const p = this.p
    if (this.map && this.key === undefined) return this.keyScalar()
    const value = scalarValue(p, this.resolve, this.schema)
    if (p.anchorStart !== -1) this.anchor(value)
    this.add(value)
  }

  /** A scalar as the key of the open mapping; a plain key without properties is typed only when it may be typed. */
  keyScalar(): void {
    const p = this.p
    this.keyStart = p.start
    this.keyEnd = p.end
    if (p.tag === undefined && p.anchorStart === -1) {
      const text = p.value()
      if (p.style !== PLAIN) this.key = text
      else if (this.merges && text === "<<") this.mergeKey(text)
      else if (this.maps) this.key = plainValue(p, this.resolve, text)
      else this.key = plainKey(text, this.schema) ?? keyOf(plainValue(p, this.resolve, text))
      return
    }
    const value = scalarValue(p, this.resolve, this.schema)
    if (p.anchorStart !== -1) this.anchor(value)
    this.key = this.maps ? value : keyOf(value)
  }

  /** A plain `<<` key with merge keys on: its value merges into the mapping. */
  mergeKey(text: string): void {
    this.key = text
    this.merging = true
  }

  /** Places a value: the document's root, a sequence item, a mapping's key (an alias) or value. */
  add(value: unknown): void {
    const node = this.node
    if (!this.map) {
      if (node === undefined) this.root = value
      else (node as unknown[]).push(value)
      return
    }
    const key = this.key
    if (key === undefined) return this.aliasKey(value)
    this.key = undefined
    if (this.merging) return this.mergeValue(value, this.keyStart, this.keyEnd)
    if (this.maps) return this.addMember(node as Map<unknown, unknown>, key, value)
    if (Object.hasOwn(node as Mapping, key as string)) this.duplicate(node as Mapping, key as string, value)
    else store(node as Mapping, key as string, value)
  }

  /** A key that is already in the open mapping: replaces a merged member, else by the duplicate-key policy. */
  duplicate(map: Mapping, key: string, value: unknown): void {
    const duplicates = this.settings.duplicates
    if (this.merged?.delete(key) === true || duplicates === DUPLICATE_LAST) return store(map, key, value)
    if (duplicates === DUPLICATE_ERROR) this.duplicateError(key)
  }

  /** A key defined twice (`key`: its text, when it is a scalar). */
  duplicateError(key: string | undefined): void {
    const what = key === undefined ? "a key" : `the key '${key}'`
    this.p.s.fail("duplicate-key", `${what} is defined twice`, this.keyStart, this.keyEnd)
  }

  /** A member of a `Map` mapping: a collection key is found by equality, a scalar key as a `Map` finds it. */
  addMember(map: Map<unknown, unknown>, key: unknown, value: unknown): void {
    const stored = this.storedKey(key)
    if (!map.has(stored)) {
      map.set(stored, value)
      return
    }
    const duplicates = this.settings.duplicates
    if (this.merged?.delete(stored) === true || duplicates === DUPLICATE_LAST) {
      map.set(stored, value)
      return
    }
    if (duplicates === DUPLICATE_ERROR)
      this.duplicateError(typeof key === "object" && key !== null ? undefined : String(key))
  }

  /** An alias as a key: with `maps` its value; else its scalar value as a string (a collection is an error). */
  aliasKey(value: unknown): void {
    if (!this.maps && typeof value === "object" && value !== null) this.complexKey()
    this.keyStart = this.p.start
    this.keyEnd = this.p.end
    this.key = this.maps ? value : keyOf(value as Scalar)
  }

  complexKey(): never {
    return this.p.s.fail(
      "complex-key",
      "a collection as a mapping key needs `maps: true` (a JS object has string keys)",
      this.p.start,
      this.p.end,
    )
  }

  mergeValue(value: unknown, start: number, end: number): void {
    this.merging = false
    const merged = (this.merged ??= new Set())
    const ok = this.maps ? this.mergeMap(value, merged) : merge(this.node as Mapping, value, merged as Set<string>)
    if (!ok)
      this.p.s.fail("invalid-merge", "a merge key's value must be a mapping or a sequence of mappings", start, end)
  }

  /** Merges `Map` sources into the open `Map` mapping (a collection key is found by equality). */
  mergeMap(value: unknown, merged: Set<unknown>): boolean {
    const sources = mergeSources(value)
    if (sources === undefined) return false
    const map = this.node as Map<unknown, unknown>
    for (const source of sources) {
      for (const [sourceKey, member] of source) {
        const key = this.storedKey(sourceKey)
        if (map.has(key)) continue
        map.set(key, member)
        merged.add(key)
      }
    }
    return true
  }

  /** The key under which `key` is stored in the open `Map` mapping: an equal collection key already in it, else itself. */
  storedKey(key: unknown): unknown {
    if (typeof key !== "object" || key === null) return key
    const id = (this.equality as KeyEquality).id(key)
    const ids = (this.ids ??= new Map<string, unknown>())
    const known = ids.get(id)
    if (known !== undefined) return known
    ids.set(id, key)
    return key
  }

  anchor(value: unknown): void {
    ;(this.anchors ??= new Map<string, unknown>()).set(this.p.anchor() as string, value)
  }

  /** A collection's start event: `container` is placed (or, under `<<`, merged when it ends) and becomes open. */
  open(container: Container, map: boolean): void {
    const p = this.p
    if (p.tag !== undefined) collectionTag(p, map, this.schema)
    if (p.anchorStart !== -1) this.anchor(container)
    let flags = this.map ? MAP : 0
    if (this.merging) {
      flags |= MERGE_CHILD
      this.merging = false
      this.key = undefined
      this.mergeSpans.push(this.keyStart, this.keyEnd)
    } else if (this.map && this.key === undefined) {
      if (!this.maps) this.complexKey()
      flags |= KEY_CHILD
      this.mergeSpans.push(p.start)
    } else this.add(container)
    if (this.maps) this.openMap(container)
    this.nodes.push(this.node)
    this.flags.push(flags)
    this.mergedSets.push(this.merged)
    this.node = container
    this.map = map
    this.merged = undefined
  }

  /** With `maps`: a collection still being read is equal only to itself; a mapping's keys by id are saved. */
  openMap(container: Container): void {
    ;(this.equality as KeyEquality).open.add(container)
    this.idMaps.push(this.ids)
    this.ids = undefined
  }

  /** A collection's end event: its parent is open again. */
  close(): void {
    const child = this.node as Container
    const flags = this.flags.pop() as number
    this.node = this.nodes.pop()
    this.merged = this.mergedSets.pop()
    this.map = (flags & MAP) !== 0
    if (this.maps) {
      ;(this.equality as KeyEquality).open.delete(child)
      this.ids = this.idMaps.pop()
    }
    if ((flags & KEY_CHILD) !== 0) {
      this.keyStart = this.mergeSpans.pop() as number
      this.keyEnd = this.p.end
      this.key = child
      return
    }
    if ((flags & MERGE_CHILD) === 0) return
    const end = this.mergeSpans.pop() as number
    this.mergeValue(child, this.mergeSpans.pop() as number, end)
  }

  alias(): void {
    const p = this.p
    const name = p.anchor() as string
    const anchors = this.anchors
    if (anchors === undefined || !anchors.has(name)) {
      return p.s.fail("undefined-alias", `the anchor '${name}' is not defined`, p.start, p.end)
    }
    this.add(anchors.get(name))
  }

  /** A document's start or end (stream events need nothing). */
  document(kind: number): void {
    if (kind === DOCUMENT_START_EVENT) this.startDocument()
    else if (kind === DOCUMENT_END_EVENT) this.documents.push(this.root)
  }

  startDocument(): void {
    const p = this.p
    const settings = this.settings
    if (!settings.all && this.documents.length > 0) {
      p.s.fail("extra-document", "a second document (read every document with `all: true`)", p.start, p.end)
    }
    this.schema = schemaOf(settings.schema, p.version)
    this.resolve = RESOLVE[this.schema] as Resolve
    this.merges = settings.merge ?? this.schema === YAML_11
    this.anchors = undefined
    this.root = null
  }
}

/** Composes every document of the stream; their data. */
export const compose = (p: EventState, settings: ComposeSettings): unknown[] => {
  const c = new Composer(p, settings)
  const maps = settings.maps
  for (let kind = nextEvent(p); kind !== 0; kind = nextEvent(p)) {
    if (kind === SCALAR_EVENT) c.scalar()
    else if (kind === MAPPING_START_EVENT) c.open(maps ? new Map() : {}, true)
    else if (kind === MAPPING_END_EVENT || kind === SEQUENCE_END_EVENT) c.close()
    else if (kind === SEQUENCE_START_EVENT) c.open([], false)
    else if (kind === ALIAS_EVENT) c.alias()
    else c.document(kind)
  }
  return c.documents
}
