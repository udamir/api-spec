/**
 * Replaying change lists on one content (AD §6.5, RV-003): the lists of a history entry (or a folded group) applied in
 * the order `rename`, `remove`, `update`, `add` to a content value. A root rename (a file move) does not change the
 * content. Contents are compared in canonical form, because the serializer orders every map but `properties`.
 */
import { rootKindOf, type FileKind } from '../layout/index.ts';
import { order } from '../normalize/index.ts';
import type { Context } from '../oas/index.ts';
import { addNode, removeNode, renameNode, updateNode, type Applied } from '../paths/index.ts';
import { BASE_VERSION, CHANGE_LISTS, wrapModel, type ChangeListName, type ChangeLists } from '../revision/index.ts';
import { deepEqualOrdered, getProp, isJsonObject, type Json } from '../util/index.ts';

type Item = { readonly path: string; readonly value?: Json; readonly to?: string };

/** One change item applied to a content value. */
export function applyChange(root: Json, context: Context, change: { list: ChangeListName; item: Item }): Applied {
  const { list, item } = change;
  const target = { root, context, path: item.path };
  /* v8 ignore next -- rename items have a target */
  if (list === 'rename') return renameNode(target, item.to ?? '');
  if (list === 'remove') return removeNode(target);
  /* v8 ignore next -- value items have a value */
  return list === 'update' ? updateNode(target, item.value ?? null) : addNode(target, item.value ?? null);
}

/** The content after the lists, or `undefined` when an item does not apply. */
export function replayLists(content: Json, context: Context, lists: ChangeLists): Json | undefined {
  let value = content;
  for (const list of CHANGE_LISTS)
    for (const item of lists[list] ?? []) {
      if (list === 'rename' && item.path === '') continue;
      const applied = applyChange(value, context, { list, item });
      if (!applied.ok) return undefined;
      value = applied.value;
    }
  return value;
}

/** A content in canonical member order (model contents ordered under a version key, as they are written). */
export function canonicalContent(content: Json, kind: FileKind, model: boolean): Json {
  if (!model) return order(content, rootKindOf(kind));
  const wrapped = order(wrapModel({ version: BASE_VERSION, content, history: [] }), rootKindOf(kind));
  /* v8 ignore next -- the wrapper is an object holding the version key */
  return isJsonObject(wrapped) ? (getProp(wrapped, BASE_VERSION) ?? null) : wrapped;
}

/** Whether two contents are written the same way. */
export function sameContent(a: Json, b: Json, file: { readonly kind: FileKind; readonly model: boolean }): boolean {
  return deepEqualOrdered(canonicalContent(a, file.kind, file.model), canonicalContent(b, file.kind, file.model));
}
