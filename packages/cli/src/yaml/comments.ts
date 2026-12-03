/**
 * The comments of a YAML text with the JSON Pointer of the node each one is attached to (MCD §3 principle 6, §9 step 4):
 * the document's own comments at `''`, a map entry's comments (before its key, on its key line, after its value) at the
 * entry, a sequence item's at the item. Used to tell which comments a rewrite of an authored file lost. Reading only:
 * writing goes through the serializer and `editYaml`.
 */
import { isMap, isNode, isSeq, parseDocument } from 'yaml';
import { childPointer } from '../util/index.ts';

export interface YamlComment {
  /** The pointer of the node the comment is attached to */
  readonly pointer: string;
  /** The comment text without `#` (one entry per attached comment block) */
  readonly text: string;
}

interface Commented {
  readonly commentBefore?: string | null;
  readonly comment?: string | null;
}

function commented(node: unknown): Commented {
  return isNode(node) ? node : {};
}

function push(out: YamlComment[], pointer: string, ...texts: readonly (string | null | undefined)[]): void {
  for (const text of texts) if (typeof text === 'string' && text.trim() !== '') out.push({ pointer, text });
}

function keyText(key: unknown): string {
  const value = isNode(key) && 'value' in key ? key.value : key;
  return String(value);
}

/** Where a value's leading comment belongs: a collection's precedes its first child (the library keeps it there). */
function leadPointer(value: unknown, at: string): string {
  if (isMap(value) && value.items[0] !== undefined) return childPointer(at, keyText(value.items[0].key));
  return isSeq(value) && value.items.length > 0 ? childPointer(at, 0) : at;
}

function walk(out: YamlComment[], node: unknown, pointer: string): void {
  if (isMap(node))
    for (const pair of node.items) {
      const at = childPointer(pointer, keyText(pair.key));
      const key = commented(pair.key);
      const value = commented(pair.value);
      push(out, at, key.commentBefore, key.comment);
      push(out, leadPointer(pair.value, at), value.commentBefore);
      walk(out, pair.value, at);
      push(out, at, value.comment);
    }
  if (isSeq(node))
    for (const [index, item] of node.items.entries()) {
      const at = childPointer(pointer, index);
      push(out, at, commented(item).commentBefore, commented(item).comment);
      walk(out, item, at);
    }
}

/** Every comment of a YAML text, in text order. A text that does not parse has none. */
export function yamlComments(text: string): YamlComment[] {
  const document = parseDocument(text, { version: '1.2', uniqueKeys: false });
  const out: YamlComment[] = [];
  const contents: unknown = document.contents;
  push(out, '', document.commentBefore);
  push(out, leadPointer(contents, ''), commented(contents).commentBefore);
  walk(out, contents, '');
  push(out, '', commented(contents).comment, document.comment);
  return out;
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
