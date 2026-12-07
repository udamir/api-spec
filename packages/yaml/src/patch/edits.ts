// The edits of `patch`, applied to the data read from the text and to the notes beside it in step: a node's comments
// move with it, a replaced node keeps the comments around it and loses those inside it, a deleted node loses all of
// them. Values given in edits are never changed: a later edit inside one copies the containers on its way.

/* oxlint-disable typescript/no-unsafe-type-assertion -- containers are read by their own keys */
import type { Note } from "../emit/notes.ts"
import type { Path } from "../emit/options.ts"
import { store } from "../parse/members.ts"
import { isIndexKey } from "./notes.ts"

/** A change to a YAML text, at a path of the document. */
export type YamlEdit =
  /** Replaces the node at `path`, or adds a mapping member that does not exist (at the end of the mapping). */
  | { readonly op: "set"; readonly path: Path; readonly value: unknown }
  /**
   * Adds a node that must not exist: a mapping member (before the member `before`, else last) or a sequence item at
   * an index up to the length (`"-"`: at the end).
   */
  | { readonly op: "insert"; readonly path: Path; readonly value: unknown; readonly before?: string | undefined }
  /** Removes a node that must exist, with its comments. */
  | { readonly op: "delete"; readonly path: Path }

/** Why an edit could not be applied. */
export type EditFailure = "missing" | "exists" | "not-container"

type Mapping = Record<string, unknown>
type Container = Mapping | unknown[]

const isContainer = (value: unknown): value is Container => typeof value === "object" && value !== null

/** A sequence index from a path segment (a number, or the decimal text of one); -1 for anything else. */
const indexOf = (segment: string | number): number => {
  if (typeof segment === "number") return Number.isSafeInteger(segment) && segment >= 0 ? segment : -1
  return /^(?:0|[1-9][0-9]*)$/.test(segment) ? Number(segment) : -1
}

/** Shifts the notes of a sequence's items at and after `index` by `by` (dropping the item's at `index` for -1). */
const shift = (note: Note | undefined, index: number, by: number): void => {
  const entries = note?.entries
  if (note === undefined || entries === undefined) return
  const next = new Map<string, Note>()
  for (const [key, entry] of entries) {
    const at = Number(key)
    if (at < index) next.set(key, entry)
    else if (by > 0 || at > index) next.set(String(at + by), entry)
  }
  note.entries = next
}

/** A replaced node keeps its comments, not its spelling nor the notes of its entries. */
const replaced = (note: Note | undefined): void => {
  if (note === undefined) return
  note.spelling = undefined
  note.order = undefined
  note.entries = undefined
}

/** Puts `key` into a key order before `before` (last when it is not there). */
const insertKey = (keys: string[], key: string, before: string | undefined): void => {
  const at = before === undefined ? -1 : keys.indexOf(before)
  keys.splice(at === -1 ? keys.length : at, 0, key)
}

const fail = (what: string): never => {
  throw new TypeError(`@api-spec/yaml: invalid edit: ${what}`)
}

const isSegment = (segment: unknown): boolean => typeof segment === "string" || typeof segment === "number"

const OPS: ReadonlySet<unknown> = new Set(["set", "insert", "delete"])

const checked = (edit: YamlEdit): YamlEdit => {
  if (typeof edit !== "object" || edit === null) fail("not an object")
  if (!OPS.has(edit.op)) fail(`op ${JSON.stringify(edit.op)}`)
  const path: unknown = edit.path
  if (!Array.isArray(path) || !path.every(isSegment)) fail("path is not an array of strings and numbers")
  if (edit.op === "insert" && edit.before !== undefined && typeof edit.before !== "string") fail("before")
  return edit
}

/** The data being edited and its notes. */
export class Edits {
  data: unknown
  readonly root: Note
  /** Containers of values given in edits (and inside them): copied before an edit changes them. */
  readonly shared = new Set<object>()

  constructor(data: unknown, root: Note) {
    this.data = data
    this.root = root
  }

  /** Applies an edit; the reason when it cannot be applied. */
  apply(input: YamlEdit): EditFailure | undefined {
    const edit = checked(input)
    const path = edit.path
    if (path.length === 0) return edit.op === "set" ? this.replaceRoot(edit.value) : "not-container"
    const parent = this.parentOf(path)
    if (typeof parent === "string") return parent
    const last = path[path.length - 1] as string | number
    const note = this.noteAt(path)
    if (Array.isArray(parent)) return this.inSequence(edit, parent, last, note)
    const key = String(last)
    if (edit.op === "delete") return this.remove(parent, key, note)
    if (Object.hasOwn(parent, key)) return edit.op === "insert" ? "exists" : this.replace(parent, key, edit, note)
    this.add(parent, key, edit, note)
    return undefined
  }

  replaceRoot(value: unknown): undefined {
    this.data = this.given(value)
    replaced(this.root)
    return undefined
  }

  /** A value from an edit: its containers are copied before a later edit changes them. */
  given(value: unknown): unknown {
    if (isContainer(value)) this.shared.add(value)
    return value
  }

  /** The container at `path` without its last segment (copied when it is shared), or why there is none. */
  parentOf(path: Path): Container | EditFailure {
    let at: unknown = this.data
    for (let i = 0; i < path.length - 1; i++) {
      if (!isContainer(at)) return "missing"
      const segment = path[i] as string | number
      const key = Array.isArray(at) ? indexOf(segment) : String(segment)
      if (Array.isArray(at) ? key === -1 || (key as number) >= at.length : !Object.hasOwn(at, key)) return "missing"
      at = this.owned(at, key)
    }
    return isContainer(at) ? at : "not-container"
  }

  /** The entry `key` of `container`, a copy of it in its place when it is shared. */
  owned(container: Container, key: string | number): unknown {
    const value = (container as Record<string | number, unknown>)[key]
    if (!isContainer(value) || !this.shared.has(value)) return value
    const copy: Container = Array.isArray(value) ? value.slice() : {}
    if (!Array.isArray(value)) for (const k of Object.keys(value)) store(copy as Mapping, k, value[k])
    for (const entry of Object.values(copy)) if (isContainer(entry)) this.shared.add(entry)
    if (Array.isArray(container)) container[key as number] = copy
    else store(container, key as string, copy)
    return copy
  }

  /** The note of the parent of `path`, if it has one. */
  noteAt(path: Path): Note | undefined {
    let note: Note | undefined = this.root
    for (let i = 0; i < path.length - 1 && note !== undefined; i++) note = note.entries?.get(String(path[i]))
    return note
  }

  /** The note of the parent of `path`, created (with its ancestors') when it has none. */
  noteOf(path: Path): Note {
    let note = this.root
    for (let i = 0; i < path.length - 1; i++) note = note.entry(String(path[i]))
    return note
  }

  remove(map: Mapping, key: string, note: Note | undefined): EditFailure | undefined {
    if (!Object.hasOwn(map, key)) return "missing"
    delete map[key]
    note?.entries?.delete(key)
    const order = note?.order
    if (order !== undefined) order.splice(order.indexOf(key), 1)
    return undefined
  }

  replace(map: Mapping, key: string, edit: YamlEdit, note: Note | undefined): undefined {
    store(map, key, this.given((edit as { readonly value: unknown }).value))
    replaced(note?.entries?.get(key))
    return undefined
  }

  /**
   * A new member: last, or before the member `before`. Where the object's own order would differ (an insert before a
   * member, an integer-like key, which an object puts first), the mapping's note keeps the order.
   */
  add(map: Mapping, key: string, edit: YamlEdit, note: Note | undefined): void {
    const before = edit.op === "insert" ? edit.before : undefined
    const keys = note?.order
    if (keys !== undefined) insertKey(keys, key, before)
    else if (isIndexKey(key) || (before !== undefined && Object.hasOwn(map, before))) {
      const order = Object.keys(map)
      insertKey(order, key, before)
      ;(note ?? this.noteOf(edit.path)).order = order
    }
    store(map, key, this.given((edit as { readonly value: unknown }).value))
  }

  inSequence(edit: YamlEdit, items: unknown[], last: string | number, note: Note | undefined): EditFailure | undefined {
    const append = edit.op === "insert" && last === "-"
    const index = append ? items.length : indexOf(last)
    const limit = edit.op === "insert" ? items.length : items.length - 1
    if (index === -1 || index > limit) return "missing"
    if (edit.op === "set") {
      items[index] = this.given(edit.value)
      replaced(note?.entries?.get(String(index)))
    } else if (edit.op === "insert") {
      items.splice(index, 0, this.given(edit.value))
      shift(note, index, 1)
    } else {
      items.splice(index, 1)
      shift(note, index, -1)
    }
    return undefined
  }

  /**
   * Under a key order, the comment above the root mapping's first entry describes the file: it stays at the top,
   * above whichever entry is first.
   */
  fileComment(): void {
    const data = this.data
    if (!isContainer(data) || Array.isArray(data)) return
    const first = (this.root.order ?? Object.keys(data))[0]
    const note = first === undefined ? undefined : this.root.entries?.get(first)
    if (note?.before === undefined) return
    this.root.lead = note.before
    note.before = undefined
  }
}
