// `stringify`: a value as a YAML document in block style, on an explicit stack (no depth limit). The data model is
// JSON's: an object is a mapping of its own enumerable string keys in their order, `toJSON` is called, a member whose
// value is undefined, a function or a symbol is left out and such an item is null; numbers that JSON cannot write are
// `.inf`, `-.inf`, `.nan`. An object met twice is written twice; one that contains itself throws a TypeError.

import { Emitter, primitiveText, skipped, toData, type KeyOrder } from "./emitter.ts"
import { commentBlock, headerComment, isBlock, lineComment, notesOf, type Note } from "./notes.ts"
import { resolve, type StringifyOptions, type Styles } from "./options.ts"
import { stringText } from "./scalar.ts"

/** The text of a root scalar with its comment after (on its row, or in a block scalar's header). */
const scalarRoot = (text: string, after: string | undefined): string => {
  if (after === undefined) return text
  return isBlock(text) ? headerComment(text, after) : lineComment(text, after, "")
}

/**
 * The document of `root` (its text `body` written) with the root's comments: the document's comment before it and an
 * empty row, the content's comment right above it, the content's comment after it (on a scalar's row, below a
 * collection), and the document's comment after it, after an empty row (none after a block scalar that keeps its
 * final empty rows).
 */
const withComments = (body: string, note: Note, container: boolean): string => {
  const { before, lead, after, trail } = note
  let out = before === undefined ? "" : `${commentBlock(before, "")}\n\n`
  if (lead !== undefined) out += `${commentBlock(lead, "")}\n`
  if (after === undefined || !container) out += body
  else if (body.length > 3) out += `${body}${commentBlock(after, "")}\n`
  else out += `${lineComment(body.slice(0, 2), after, "")}\n`
  if (trail !== undefined) out += `${out.endsWith("\n\n") ? "" : "\n"}${commentBlock(trail, "")}\n`
  return out
}

/** `value` as a document: the writer behind `stringify` and `patch` (`note`: the root's note). */
export const write = (value: unknown, styles: Styles, note: Note | undefined, order: KeyOrder | undefined): string => {
  const root = toData(value, "")
  if (skipped(root)) throw new TypeError(`@api-spec/yaml: stringify cannot write ${typeof root}`)
  const container = typeof root === "object" && root !== null
  if (!container) {
    const text =
      note?.spelling ?? (typeof root === "string" ? stringText(root, styles, styles.pad, "") : primitiveText(root))
    return note === undefined ? `${text}\n` : withComments(`${scalarRoot(text, note.after)}\n`, note, false)
  }
  const body = new Emitter(styles, order).run(root, note)
  return note === undefined ? body : withComments(body, note, true)
}

/** The `keys` option, checked. */
export const keysOption = (keys: KeyOrder | undefined): KeyOrder | undefined => {
  if (keys === undefined || typeof keys === "function") return keys
  throw new TypeError(`@api-spec/yaml: invalid option keys: ${typeof keys}`)
}

/**
 * `value` as a YAML document: block style, keys in the value's order (or as `keys` orders them), `{}` and `[]` for
 * empty collections, strings in the styles of `options` (by default plain where every YAML 1.1 and 1.2 reader reads
 * them back unchanged, else double-quoted; literal blocks for multi-line strings), the `comments` at their nodes, one
 * final line break. No depth limit. The data model is JSON's (`toJSON` called; members that are undefined, functions
 * or symbols left out, such items written as null); NaN and the infinities are `.nan`, `.inf`, `-.inf`; an object met
 * twice is written twice. Throws a TypeError for a value that contains itself, a BigInt, a root that is undefined, a
 * function or a symbol, or an invalid option.
 */
export function stringify(value: unknown, options?: StringifyOptions): string {
  const styles = resolve(options ?? {})
  const order = keysOption(options?.keys)
  const comments = options?.comments
  return write(value, styles, comments === undefined ? undefined : notesOf(comments), order)
}
