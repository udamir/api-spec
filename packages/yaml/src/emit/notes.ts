// What the writer adds to a value: comments at nodes and the order of keys. A note belongs to a node by its path (a
// tree of notes beside the value), so the writer finds a node's note while it walks, without building paths.
// Comments are written as yaml 2 writes the comments of its document model, so that a text read with its comments
// and written again keeps them in their places.

import { at } from "./at.ts"
import type { Path, YamlComment } from "./options.ts"

/** The comments, the source spelling and the key order of a node, and the notes of its entries. */
export class Note {
  /** Above the entry; at the root, above the document (an empty row follows it). */
  before: string | undefined = undefined
  /** A member's: between its key and its value (on the rows below the key); at the root, right above the content. */
  lead: string | undefined = undefined
  /** After the node: on its row, or below a collection. */
  after: string | undefined = undefined
  /** At the root: the document's comment after its content (an empty row precedes it). */
  trail: string | undefined = undefined
  /** The text to write for a null, boolean or number scalar instead of the writer's (`patch`: the source's). */
  spelling: string | undefined = undefined
  /** A mapping's key order where the value's own order differs (integer-like keys come first in an object). */
  order: string[] | undefined = undefined
  /** The notes of the entries, by key (a sequence's by index as a string). */
  entries: Map<string, Note> | undefined = undefined

  /** Adds `text` to the comment `field`, on a new line. */
  add(field: Field, text: string): void {
    const to = this[field]
    this[field] = to === undefined ? text : `${to}\n${text}`
  }

  /** The note of the entry `key`, created when it has none. */
  entry(key: string): Note {
    const entries = (this.entries ??= new Map<string, Note>())
    let note = entries.get(key)
    if (note === undefined) entries.set(key, (note = new Note()))
    return note
  }
}

/** A note's comment fields. */
export type Field = "before" | "lead" | "after" | "trail"

const fail = (what: string): never => {
  throw new TypeError(`@api-spec/yaml: invalid option comments: ${what}`)
}

/** The note of `path` under `root`. */
const noteAt = (root: Note, path: Path): Note => {
  if (!Array.isArray(path)) fail("a path is not an array")
  let note = root
  for (let i = 0; i < path.length; i++) {
    const segment: unknown = at(path, i)
    if (typeof segment !== "string" && typeof segment !== "number") fail("a path segment is not a string or a number")
    note = note.entry(String(segment))
  }
  return note
}

/** The note field of a placement (`after` at the root: the document's comment after its content). */
const fieldOf = (placement: unknown, root: boolean): Field => {
  if (placement === "before") return "before"
  if (placement === "key") return "lead"
  return placement === "after" ? (root ? "trail" : "after") : fail(`placement ${JSON.stringify(placement)}`)
}

/** Adds a comment to the notes under `root`. */
const note = (root: Note, comment: YamlComment): void => {
  const { path, placement, text } = comment
  const field = fieldOf(placement, Array.isArray(path) && path.length === 0)
  if (typeof text !== "string") fail("a text is not a string")
  if (text !== "") noteAt(root, path).add(field, text)
}

/** The notes of `comments` (undefined when there are none). */
export const notesOf = (comments: readonly YamlComment[]): Note | undefined => {
  if (!Array.isArray(comments)) fail("not an array")
  if (comments.length === 0) return undefined
  const root = new Note()
  for (let i = 0; i < comments.length; i++) note(root, at(comments, i))
  return root
}

/** A comment's lines with `#` (a line of one space is `#` alone, an empty line stays empty: yaml's `commentString`). */
const commentLines = (text: string): string[] => {
  const lines = text.split("\n")
  for (let i = 0; i < lines.length; i++) {
    const line = at(lines, i)
    if (line !== "") lines[i] = line === " " ? "#" : `#${line}`
  }
  return lines
}

/** A comment as rows at `pad` (empty lines stay empty), without the final line break. */
export const commentBlock = (text: string, pad: string): string => {
  const lines = commentLines(text)
  let out = ""
  for (let i = 0; i < lines.length; i++) {
    const line = at(lines, i)
    out += i === 0 ? "" : "\n"
    if (line !== "") out += pad + line
  }
  return out
}

/** A comment after `row` (its text so far): on the row, or on the rows below at `pad` when it has several lines. */
export const lineComment = (row: string, text: string, pad: string): string =>
  text.includes("\n") ? `${row}\n${commentBlock(text, pad)}` : `${row} ${commentBlock(text, "")}`

/** A block scalar's text with a comment on its header row (line breaks of the comment become spaces, as yaml's). */
export const headerComment = (scalar: string, text: string): string => {
  const end = scalar.indexOf("\n")
  return `${scalar.slice(0, end)} ${commentBlock(text.replace(/ ?[\r\n]+/g, " "), "")}${scalar.slice(end)}`
}

/** Whether a scalar's text is a block scalar (its header starts with `|` or `>`). */
export const isBlock = (text: string): boolean => {
  const first = text.charCodeAt(0)
  return first === 0x7c || first === 0x3e
}

/** `own` keys in the order `listed` asks for: listed keys that are own first, the others after in their order. */
export const ordered = (own: readonly string[], listed: unknown): readonly string[] => {
  if (!Array.isArray(listed)) throw new TypeError("@api-spec/yaml: the keys option must return an array of keys")
  if (listed.length === 0) return own
  const present = new Set(own)
  const out: string[] = []
  for (let i = 0; i < listed.length; i++) {
    const key: unknown = listed[i]
    if (typeof key === "string" && present.delete(key)) out.push(key)
  }
  if (out.length === 0) return own
  for (let i = 0; i < own.length; i++) if (present.has(at(own, i))) out.push(at(own, i))
  return out
}
