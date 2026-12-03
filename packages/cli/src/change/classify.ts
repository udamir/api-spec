/**
 * The replay table of AD §9.7 step 3 for one change item: against the target's node, with the value at the old base
 * as the precondition. `apply` (R1, R2, R4) carries the new content; `already` (R3) drops the change; `conflict` is K1
 * (the node changed to another value) or K2 (deleted on one side, changed on the other).
 */
import { contentContext, type StateFile } from '../migrate/index.ts';
import {
  addNode,
  matchesSelector,
  removeNode,
  renameNode,
  resolveParent,
  selectorFor,
  updateNode,
  type Applied,
} from '../paths/index.ts';
import type { ChangeListName } from '../revision/index.ts';
import { formatPointer, isJsonArray, optional, parsePointer, type Json } from '../util/index.ts';
import type { Item } from './draft.ts';
import { nodeOf, same } from './nodes.ts';
import type { PendingConflict } from './types.ts';

export type Outcome =
  | { readonly kind: 'apply'; readonly content: Json }
  | { readonly kind: 'already' }
  | { readonly kind: 'conflict'; readonly conflict: Omit<PendingConflict, 'file'> };

export interface ItemInput {
  /** The target's file (names after the target's moves), `undefined` when the target has none */
  readonly file: StateFile | undefined;
  readonly list: ChangeListName;
  /** The item with its path rewritten through the target's renames */
  readonly item: Item;
  /** The node at the old base (before this change), `undefined` when absent */
  readonly before: Json | undefined;
}

function conflict(kind: 'K1' | 'K2', values: Omit<PendingConflict, 'kind' | 'file'>): Outcome {
  return { kind: 'conflict', conflict: { kind, ...values } };
}

/** The applied change; a failure here would mean the precondition checked just before did not hold. */
function applied(result: Applied, fallback: Omit<PendingConflict, 'kind' | 'file'>): Outcome {
  /* v8 ignore next -- the node (or the rename's source and free target) was found just before */
  return result.ok ? { kind: 'apply', content: result.value } : conflict('K2', fallback);
}

/** The element of an array with the identity `value` has (what `add` met as `exists`). */
function twinOf(file: StateFile, path: string, value: Json): Json | undefined {
  const { parent } = resolveParent(file.content, contentContext(file), path);
  /* v8 ignore next -- `add` met an existing identity, so the parent is an array */
  if (!parent.ok || !isJsonArray(parent.value)) return undefined;
  const selector = selectorFor(parent.context, value, parent.value.length);
  /* v8 ignore next -- `add` met an existing identity, so the value has one */
  return selector === undefined ? undefined : parent.value.find((element) => matchesSelector(selector, element));
}

function replayAdd(input: ItemInput, file: StateFile): Outcome {
  /* v8 ignore next -- add items have a value */
  const value = input.item.value ?? null;
  const path = input.item.path;
  const result = addNode({ root: file.content, context: contentContext(file), path }, value);
  if (result.ok) return { kind: 'apply', content: result.value };
  if (result.reason !== 'exists') return conflict('K2', { path, migration: value });
  const existing = nodeOf(file, path) ?? twinOf(file, path, value);
  return same(existing, value)
    ? { kind: 'already' }
    : conflict('K1', { path, migration: value, ...optional('target', existing) });
}

function replayRemove(input: ItemInput, file: StateFile): Outcome {
  const path = input.item.path;
  const node = nodeOf(file, path);
  if (node === undefined) return { kind: 'already' };
  const values = { path, target: node, ...optional('base', input.before) };
  if (!same(node, input.before)) return conflict('K2', values);
  return applied(removeNode({ root: file.content, context: contentContext(file), path }), values);
}

function replayUpdate(input: ItemInput, file: StateFile): Outcome {
  const path = input.item.path;
  /* v8 ignore next -- update items have a value */
  const value = input.item.value ?? null;
  const node = nodeOf(file, path);
  const base = optional('base', input.before);
  if (node === undefined) return conflict('K2', { path, migration: value, ...base });
  if (same(node, value)) return { kind: 'already' };
  if (!same(node, input.before)) return conflict('K1', { path, target: node, migration: value, ...base });
  return applied(updateNode({ root: file.content, context: contentContext(file), path }, value), {
    path,
    migration: value,
  });
}

/** The path of the member a rename creates. */
export function renamedPath(path: string, to: string): string {
  /* v8 ignore next -- change paths are parsed pointers */
  const segments = parsePointer(path) ?? [];
  return formatPointer([...segments.slice(0, -1), to]);
}

/** The new name of a rename item. */
function newName(item: Item): string {
  /* v8 ignore next -- rename items have a new name */
  return item.to ?? '';
}

/** The path an item's conflict is about: the new member for a rename, else the item's path. */
function conflictPath(list: ChangeListName, item: Item): string {
  return list === 'rename' ? renamedPath(item.path, newName(item)) : item.path;
}

function replayRename(input: ItemInput, file: StateFile): Outcome {
  const { path } = input.item;
  const to = newName(input.item);
  const dest = renamedPath(path, to);
  const source = nodeOf(file, path);
  const there = nodeOf(file, dest);
  const values = {
    path: dest,
    ...optional('target', there),
    ...optional('migration', input.before),
  };
  if (source === undefined)
    return there !== undefined && same(there, input.before) ? { kind: 'already' } : conflict('K2', values);
  if (there !== undefined) return conflict('K1', values);
  return applied(renameNode({ root: file.content, context: contentContext(file), path }, to), values);
}

const REPLAYERS: Readonly<Record<ChangeListName, (input: ItemInput, file: StateFile) => Outcome>> = {
  add: replayAdd,
  remove: replayRemove,
  update: replayUpdate,
  rename: replayRename,
};

/** An item on a file the target does not have: a removal is already there, anything else is K2. */
function fileMissing(input: ItemInput): Outcome {
  if (input.list === 'remove') return { kind: 'already' };
  const migration = input.list === 'rename' ? input.before : input.item.value;
  return conflict('K2', {
    path: conflictPath(input.list, input.item),
    ...optional('base', input.before),
    ...optional('migration', migration),
  });
}

/** The outcome of one item on the target's file. */
export function replayItem(input: ItemInput): Outcome {
  const file = input.file;
  if (file === undefined || file.raw !== undefined) return fileMissing(input);
  return REPLAYERS[input.list](input, file);
}
