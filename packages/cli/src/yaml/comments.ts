/**
 * The comments of a YAML text with the JSON Pointer of the node each one is attached to (MCD §3 principle 6, §9 step 4):
 * the document's own comments at `''`, a map entry's comments (before its key, on its key line, after its value) at the
 * entry, a sequence item's at the item; a collection's leading comment goes to its first child. Read by `@aspec/yaml`'s
 * `parseDocument`, which places comments as the CLI did on yaml 2.9.1. Used to tell which comments a rewrite of an
 * authored file lost. Reading only: writing goes through the serializer and `editYaml`.
 */
import { parseDocument } from '@aspec/yaml';
import { formatPointer } from '../util/index.ts';

export interface YamlComment {
  /** The pointer of the node the comment is attached to */
  readonly pointer: string;
  /** The comment text without `#` (one entry per attached comment block) */
  readonly text: string;
}

/** Every comment of a YAML text, in text order (blank comments left out). */
export function yamlComments(text: string): YamlComment[] {
  return parseDocument(text, { comments: true, duplicateKeys: 'last' })
    .comments.filter((note) => note.text.trim() !== '')
    .map((note) => ({ pointer: formatPointer(note.path), text: note.text }));
}

/** The comments of `before` that `after` no longer holds (compared by text, each occurrence once). */
export function lostComments(before: string, after: string): YamlComment[] {
  const left = new Map<string, number>();
  for (const comment of yamlComments(after)) left.set(comment.text, (left.get(comment.text) ?? 0) + 1);
  return yamlComments(before).filter((comment) => {
    const count = left.get(comment.text) ?? 0;
    left.set(comment.text, count - 1);
    return count <= 0;
  });
}
