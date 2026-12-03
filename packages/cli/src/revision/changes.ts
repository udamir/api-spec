/**
 * Change items and change lists (AD §6.2): the shape shared by migration groups (MCD §6) and history entries (AD §6.5).
 * Four lists, applied after `new` in the order `rename`, `remove`, `update`, `add`. Items carry `path` plus `value`
 * (`add`, `update`) or `to` (`rename`), and an optional `note`; any other field is a structure problem.
 */
import {
  childPointer,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  optional,
  parsePointer,
  sortCodePoint,
  type Json,
  type JsonObject,
} from '../util/index.ts';

/** The change lists in application order (after `new`). */
export const CHANGE_LISTS = ['rename', 'remove', 'update', 'add'] as const;
export type ChangeListName = (typeof CHANGE_LISTS)[number];

export interface PathItem {
  /** Change path (AD §6.3): a JSON Pointer with identity selectors */
  readonly path: string;
  readonly note?: string;
}

export interface ValueItem extends PathItem {
  readonly value: Json;
}

export interface RenameItem extends PathItem {
  /** The new last segment, or for `path: ""` the new repository path of the file */
  readonly to: string;
}

export interface ChangeLists {
  readonly rename?: readonly RenameItem[];
  readonly remove?: readonly PathItem[];
  readonly update?: readonly ValueItem[];
  readonly add?: readonly ValueItem[];
}

/** What is wrong with a structure, by code; values never appear here (they are in the file at `pointer`). */
export type ProblemCode =
  | 'not-object'
  | 'not-list'
  | 'missing-field'
  | 'unknown-field'
  | 'bad-type'
  | 'bad-path'
  | 'bad-version-key'
  | 'history-sequence'
  | 'first-version';

export interface StructureProblem {
  /** JSON Pointer of the offending node in the parsed file */
  readonly pointer: string;
  readonly code: ProblemCode;
}

/** Problems sorted by pointer, then code (deterministic report order). */
export function sortProblems(problems: readonly StructureProblem[]): StructureProblem[] {
  return sortCodePoint(problems, (problem) => `${problem.pointer}\0${problem.code}`);
}

const ITEM_FIELDS: Readonly<Record<ChangeListName, readonly string[]>> = {
  rename: ['path', 'to', 'note'],
  remove: ['path', 'note'],
  update: ['path', 'value', 'note'],
  add: ['path', 'value', 'note'],
};

/** Problems with the fields of an object: members outside `allowed` (an `x-` member is never allowed here). */
export function unknownFields(object: JsonObject, allowed: readonly string[], pointer: string): StructureProblem[] {
  return Object.keys(object)
    .filter((key) => !allowed.includes(key))
    .map((key) => ({ pointer: childPointer(pointer, key), code: 'unknown-field' }));
}

/** An optional string member: its value, or a problem. */
export function optionalString(
  object: JsonObject,
  key: string,
  pointer: string,
): { readonly value?: string; readonly problem?: StructureProblem } {
  const value = getProp(object, key);
  if (value === undefined) return {};
  return isString(value) ? { value } : { problem: { pointer: childPointer(pointer, key), code: 'bad-type' } };
}

function requiredString(object: JsonObject, key: string, pointer: string): string | StructureProblem {
  const value = getProp(object, key);
  if (value === undefined) return { pointer: childPointer(pointer, key), code: 'missing-field' };
  return isString(value) ? value : { pointer: childPointer(pointer, key), code: 'bad-type' };
}

interface ItemParts {
  readonly path: string;
  readonly note?: string;
}

function itemParts(object: JsonObject, pointer: string, problems: StructureProblem[]): ItemParts | undefined {
  const path = requiredString(object, 'path', pointer);
  const note = optionalString(object, 'note', pointer);
  if (note.problem !== undefined) problems.push(note.problem);
  if (!isString(path)) problems.push(path);
  else if (parsePointer(path) === undefined)
    problems.push({ pointer: childPointer(pointer, 'path'), code: 'bad-path' });
  else return note.problem === undefined ? { path, ...optional('note', note.value) } : undefined;
  return undefined;
}

type ItemBuilder<T> = (object: JsonObject, pointer: string, problems: StructureProblem[]) => T | undefined;

const pathItem: ItemBuilder<PathItem> = itemParts;

const valueItem: ItemBuilder<ValueItem> = (object, pointer, problems) => {
  const parts = itemParts(object, pointer, problems);
  const value = getProp(object, 'value');
  if (value === undefined) problems.push({ pointer: childPointer(pointer, 'value'), code: 'missing-field' });
  return parts === undefined || value === undefined ? undefined : { ...parts, value };
};

const renameItem: ItemBuilder<RenameItem> = (object, pointer, problems) => {
  const parts = itemParts(object, pointer, problems);
  const to = requiredString(object, 'to', pointer);
  if (!isString(to)) problems.push(to);
  return parts === undefined || !isString(to) ? undefined : { ...parts, to };
};

function parseItems<T>(
  value: Json | undefined,
  at: { readonly pointer: string; readonly list: ChangeListName },
  problems: StructureProblem[],
  build: ItemBuilder<T>,
): T[] | undefined {
  if (value === undefined) return undefined;
  if (!isJsonArray(value)) {
    problems.push({ pointer: at.pointer, code: 'not-list' });
    return undefined;
  }
  return value.flatMap((item, index) => {
    const pointer = childPointer(at.pointer, index);
    if (!isJsonObject(item)) {
      problems.push({ pointer, code: 'not-object' });
      return [];
    }
    problems.push(...unknownFields(item, ITEM_FIELDS[at.list], pointer));
    const built = build(item, pointer, problems);
    return built === undefined ? [] : [built];
  });
}

/** The change lists of a group or history entry at `pointer`, with every structure problem. */
export function parseChangeLists(
  object: JsonObject,
  pointer: string,
): { readonly lists: ChangeLists; readonly problems: readonly StructureProblem[] } {
  const problems: StructureProblem[] = [];
  const at = (list: ChangeListName) => ({ pointer: childPointer(pointer, list), list });
  const lists: ChangeLists = {
    ...optional('rename', parseItems(getProp(object, 'rename'), at('rename'), problems, renameItem)),
    ...optional('remove', parseItems(getProp(object, 'remove'), at('remove'), problems, pathItem)),
    ...optional('update', parseItems(getProp(object, 'update'), at('update'), problems, valueItem)),
    ...optional('add', parseItems(getProp(object, 'add'), at('add'), problems, valueItem)),
  };
  return { lists, problems };
}

function itemJson(item: PathItem & { readonly value?: Json; readonly to?: string }): JsonObject {
  return {
    path: item.path,
    ...optional('to', item.to),
    ...optional('value', item.value),
    ...optional('note', item.note),
  };
}

/** The JSON form of change lists (only the non-empty lists). */
export function changeListsJson(lists: ChangeLists): JsonObject {
  const out: Record<string, Json> = {};
  for (const list of CHANGE_LISTS) {
    const items: readonly (PathItem & { readonly value?: Json; readonly to?: string })[] = lists[list] ?? [];
    if (items.length > 0) out[list] = items.map(itemJson);
  }
  return out;
}

/** Whether change lists hold no item. */
export function isEmptyLists(lists: ChangeLists): boolean {
  return CHANGE_LISTS.every((list) => (lists[list] ?? []).length === 0);
}
