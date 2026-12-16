// Folder `patch/`: `patch`: edits of the data read with its notes (comments, spellings, key order), written again.
// `patch`: comment-preserving edits of a YAML text. The text is read strictly (as JSON data with its comments), the
// edits change the data, and the document is written again by `stringify` with the comments at the nodes they belong
// to, so a text already in the writer's form keeps every byte the edits do not touch. All edits apply, or none.

import { readForPatch } from "../document/index.ts"
import type { YamlIssue } from "../document/issues.ts"
import type { KeyOrder } from "../emit/emitter.ts"
import { resolve, type StringifyOptions, type Styles } from "../emit/options.ts"
import { keysOption, write } from "../emit/stringify.ts"
import { Edits, type YamlEdit } from "./edits.ts"
import { notesFrom } from "./notes.ts"

export type { YamlEdit }

/** What `patch` gives: the edited text, or the first edit that failed and why. */
export type PatchResult =
  | { readonly ok: true; readonly text: string }
  | {
      readonly ok: false
      /** The edit that failed (-1: the text). */
      readonly index: number
      /**
       * `parse`: the text is not JSON data as written (syntax errors, a second document, conflict markers, duplicate
       * keys, anchors, aliases, tags outside the core schema, complex or non-string keys, numbers JSON cannot hold);
       * `missing`: the node (or its parent) does not exist; `exists`: an inserted member exists; `not-container`: the
       * parent is a scalar, or the edit inserts or deletes the root.
       */
      readonly reason: "parse" | "missing" | "exists" | "not-container"
      /** For `parse`, the errors and warnings of the text. */
      readonly issues: readonly YamlIssue[]
    }

/**
 * Applies `edits` in order to a YAML text and gives the document written again with its comments: in the writer's
 * styles (`options`, as `stringify`'s), the key order of `options.keys` applied after the edits (the comment above the
 * first entry stays at the top), a replaced node keeping the comments around it, a deleted node losing its own, the
 * source spelling of untouched nulls (`~`, an empty value), booleans (`True`) and decimal fractions (`1.0`) kept. The
 * text must be JSON data as written (one document, no anchors, aliases or custom tags, no duplicate keys). No depth
 * limit. Throws a TypeError for an invalid edit or option (`comments`: the text's own are kept).
 */
export function patch(text: string, edits: readonly YamlEdit[], options?: StringifyOptions): PatchResult {
  const { styles, order } = checked(text, edits, options)
  const read = readForPatch(text)
  if (read.issues.length > 0) return { ok: false, index: -1, reason: "parse", issues: read.issues }
  const state = new Edits(read.data, notesFrom(read.data, read.rows, read.comments))
  for (const [index, edit] of edits.entries()) {
    const reason = state.apply(edit)
    if (reason !== undefined) return { ok: false, index, reason, issues: [] }
  }
  if (order !== undefined) state.fileComment()
  return { ok: true, text: write(state.data, styles, state.root, order) }
}

/** The checked arguments: the styles and the key order. */
const checked = (
  text: unknown,
  edits: unknown,
  options: StringifyOptions | undefined,
): { styles: Styles; order: KeyOrder | undefined } => {
  if (typeof text !== "string") throw new TypeError("@api-spec/yaml: patch takes a text")
  if (!Array.isArray(edits)) throw new TypeError("@api-spec/yaml: patch takes an array of edits")
  if (options?.comments !== undefined)
    throw new TypeError("@api-spec/yaml: patch keeps the text's comments: it takes no comments option")
  return { styles: resolve(options ?? {}), order: keysOption(options?.keys) }
}
