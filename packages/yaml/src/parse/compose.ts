// The data composer: events straight to plain JS values, without a tree. Collections are created at their start
// event and placed in their parent at once (an anchored collection is the same object wherever it is aliased, also
// inside itself: a recursive alias is a real cycle); nesting lives on explicit stacks, so depth costs no call stack.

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
} from "../scanner/event-state.ts"
import { nextEvent } from "../scanner/parser.ts"
import { PLAIN } from "../scanner/tokens.ts"
import { DUPLICATE_ERROR, DUPLICATE_LAST, merge, store, type Mapping } from "./members.ts"
import { keyOf, plainKey, resolve11, resolveCore, type Resolve, type Scalar } from "./schema.ts"
import { scalarValue } from "./tags.ts"

type Container = unknown[] | Mapping

/** The composer's settings: the schema (`undefined`: by the document's `%YAML` version), merge keys, duplicates. */
export interface ComposeSettings {
  readonly v11: boolean | undefined
  readonly merge: boolean | undefined
  readonly duplicates: number
  /** Every document (else a second one is an error). */
  readonly all: boolean
}

/** Bits of a saved frame: the container is a mapping; the child that saved it merges into it. */
const MAP = 1
const MERGE_CHILD = 2

export class Composer {
  readonly p: EventState
  readonly settings: ComposeSettings
  resolve: Resolve = resolveCore
  v11 = false
  merges = false
  /** The open container (undefined at the document level) and whether it is a mapping. */
  node: Container | undefined = undefined
  map = false
  /** In a mapping: the pending key (undefined: a key comes next), its span, whether it is a merge key `<<`. */
  key: string | undefined = undefined
  keyStart = 0
  keyEnd = 0
  merging = false
  /** The keys a merge added to the open mapping (a later key replaces them). */
  merged: Set<string> | undefined = undefined
  anchors: Map<string, unknown> | undefined = undefined
  root: unknown = null
  readonly documents: unknown[] = []
  /** The saved frames of the open containers' parents. */
  readonly nodes: (Container | undefined)[] = []
  readonly flags: number[] = []
  readonly mergedSets: (Set<string> | undefined)[] = []
  /** The `<<` key spans of children that merge into their parent. */
  readonly mergeSpans: number[] = []

  constructor(p: EventState, settings: ComposeSettings) {
    this.p = p
    this.settings = settings
  }

  /** A scalar event. */
  scalar(): void {
    const p = this.p
    if (this.map && this.key === undefined) return this.keyScalar()
    const value = scalarValue(p, this.resolve)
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
      else this.key = plainKey(text, this.v11) ?? keyOf(this.resolve(text))
      return
    }
    const value = scalarValue(p, this.resolve)
    if (p.anchorStart !== -1) this.anchor(value)
    this.key = keyOf(value)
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
    if (Object.hasOwn(node as Mapping, key)) this.duplicate(node as Mapping, key, value)
    else store(node as Mapping, key, value)
  }

  /** A key that is already in the open mapping: replaces a merged member, else by the duplicate-key policy. */
  duplicate(map: Mapping, key: string, value: unknown): void {
    const duplicates = this.settings.duplicates
    if (this.merged?.delete(key) === true || duplicates === DUPLICATE_LAST) return store(map, key, value)
    if (duplicates === DUPLICATE_ERROR)
      this.p.s.fail("duplicate-key", `the key '${key}' is defined twice`, this.keyStart, this.keyEnd)
  }

  /** An alias as a key: its scalar value as a string; a collection cannot be a key of a JS object. */
  aliasKey(value: unknown): void {
    if (typeof value === "object" && value !== null) this.complexKey()
    this.keyStart = this.p.start
    this.keyEnd = this.p.end
    this.key = keyOf(value as Scalar)
  }

  complexKey(): never {
    return this.p.s.fail("complex-key", "a collection cannot be a mapping key in data", this.p.start, this.p.end)
  }

  mergeValue(value: unknown, start: number, end: number): void {
    this.merging = false
    if (!merge(this.node as Mapping, value, (this.merged ??= new Set()))) {
      this.p.s.fail("invalid-merge", "a merge key's value must be a mapping or a sequence of mappings", start, end)
    }
  }

  anchor(value: unknown): void {
    ;(this.anchors ??= new Map<string, unknown>()).set(this.p.anchor() as string, value)
  }

  /** A collection's start event: `container` is placed (or, under `<<`, merged when it ends) and becomes open. */
  open(container: Container, map: boolean): void {
    const p = this.p
    if (p.anchorStart !== -1) this.anchor(container)
    let flags = this.map ? MAP : 0
    if (this.map && this.key === undefined) this.complexKey()
    if (this.merging) {
      flags |= MERGE_CHILD
      this.merging = false
      this.key = undefined
      this.mergeSpans.push(this.keyStart, this.keyEnd)
    } else this.add(container)
    this.nodes.push(this.node)
    this.flags.push(flags)
    this.mergedSets.push(this.merged)
    this.node = container
    this.map = map
    this.merged = undefined
  }

  /** A collection's end event: its parent is open again. */
  close(): void {
    const child = this.node
    const flags = this.flags.pop() as number
    this.node = this.nodes.pop()
    this.merged = this.mergedSets.pop()
    this.map = (flags & MAP) !== 0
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
    this.v11 = settings.v11 ?? (p.version === "1.1" || p.version === "1.0")
    this.resolve = this.v11 ? resolve11 : resolveCore
    this.merges = settings.merge ?? this.v11
    this.anchors = undefined
    this.root = null
  }
}

/** Composes every document of the stream; their data. */
export const compose = (p: EventState, settings: ComposeSettings): unknown[] => {
  const c = new Composer(p, settings)
  for (let kind = nextEvent(p); kind !== 0; kind = nextEvent(p)) {
    if (kind === SCALAR_EVENT) c.scalar()
    else if (kind === MAPPING_START_EVENT) c.open({}, true)
    else if (kind === MAPPING_END_EVENT || kind === SEQUENCE_END_EVENT) c.close()
    else if (kind === SEQUENCE_START_EVENT) c.open([], false)
    else if (kind === ALIAS_EVENT) c.alias()
    else c.document(kind)
  }
  return c.documents
}
