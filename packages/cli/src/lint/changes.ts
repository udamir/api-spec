/**
 * Tree edits as a migration change group (AD §6.2, §11.4 step 3): the group names the file; each edit becomes an item
 * of `add`, `update`, `remove` or a root `rename`, its path the identity path of the node from the root of the file's
 * content (the current version of a model file), so keyed array elements are named by identity, not position.
 */
import { rootKindOf, type TreeFile } from '../layout/index.ts';
import { ROOT_CONTEXTS, childContext, type Context } from '../oas/index.ts';
import { identityPath } from '../paths/index.ts';
import { childPointer, formatPointer, parsePointer, pushTo, type Json, type JsonObject } from '../util/index.ts';
import type { TreeEdit } from './types.ts';

const LISTS: Readonly<Record<TreeEdit['op'], string>> = {
  add: 'add',
  replace: 'update',
  remove: 'remove',
  rename: 'rename',
};

function contentContext(file: TreeFile): Context {
  const root = ROOT_CONTEXTS[rootKindOf(file.kind)];
  const version = file.model?.version;
  return version === undefined ? root : childContext(root, version, file.content);
}

/** The content pointer of a file pointer (the version key of a model file removed). */
function contentPointerOf(file: TreeFile, pointer: string): string {
  return pointer.startsWith(file.contentPointer) ? pointer.slice(file.contentPointer.length) : pointer;
}

/** The identity path of a node; for an `add`, of its parent followed by the new member's name. */
function pathOf(file: TreeFile, edit: TreeEdit): string | undefined {
  const pointer = contentPointerOf(file, edit.pointer);
  const segments = parsePointer(pointer);
  if (segments === undefined) return undefined;
  const parent = edit.op === 'add' ? segments.slice(0, -1) : segments;
  const found = identityPath(file.content, contentContext(file), formatPointer(parent));
  if (!found.ok) return undefined;
  const last = segments.at(-1);
  return edit.op === 'add' && last !== undefined ? childPointer(found.path, last) : found.path;
}

function itemOf(file: TreeFile, edit: TreeEdit): JsonObject | undefined {
  if (edit.op === 'rename') return { path: '', to: edit.to ?? '' };
  const path = pathOf(file, edit);
  if (path === undefined) return undefined;
  return edit.value === undefined ? { path } : { path, value: edit.value };
}

/** The change group of edits of one file, or `undefined` when an edit's node has no identity path. */
export function changeGroup(file: TreeFile, edits: readonly TreeEdit[]): JsonObject | undefined {
  const lists = new Map<string, Json[]>();
  for (const edit of edits) {
    const item = itemOf(file, edit);
    if (item === undefined) return undefined;
    pushTo(lists, LISTS[edit.op], item);
  }
  return { file: file.path, ...Object.fromEntries(lists) };
}
