/**
 * A migration under construction (replay) or under edit (resolution): groups whose items may carry the id of the
 * conflict they hold. Building the migration drops empty groups and gives every conflict block the location of its
 * change, so a resolution can remove or replace items and the other blocks still point at theirs.
 */
import type { ChangeGroup, ConflictBlock, ChangeLocation, Migration } from '../migrate/index.ts';
import { CHANGE_LISTS, type ChangeListName, type RenameItem, type ValueItem } from '../revision/index.ts';
import { optional, type Json } from '../util/index.ts';

/** One change item: a path, and a value (`add`, `update`) or a new name (`rename`). */
export interface Item {
  readonly path: string;
  readonly value?: Json;
  readonly to?: string;
  readonly note?: string;
}

export interface KeyedItem {
  readonly item: Item;
  /** The id of the conflict this item holds */
  readonly key?: string;
}

/** A group without its lists. */
export type GroupHead = Omit<ChangeGroup, ChangeListName>;

export interface Draft {
  head: GroupHead;
  readonly lists: Record<ChangeListName, KeyedItem[]>;
  /** The id of a conflict on the group itself (`new` or `delete`) */
  key?: string;
}

/** A conflict block before its location is known. */
export type BlockSeed = Omit<ConflictBlock, 'change'>;

export function emptyLists(): Record<ChangeListName, KeyedItem[]> {
  return { rename: [], remove: [], update: [], add: [] };
}

/** The head of a group (everything but the lists). */
export function headOf(group: ChangeGroup): GroupHead {
  return {
    file: group.file,
    ...optional('new', group.new),
    ...optional('from', group.from),
    ...optional('content', group.content),
    ...optional('delete', group.delete),
    ...optional('note', group.note),
  };
}

function locationKey(location: ChangeLocation): string {
  return `${location.group}/${location.list}/${location.index}`;
}

/** The drafts of a migration, items keyed by the conflict blocks that point at them. */
export function draftsOf(migration: Migration, blocks: readonly ConflictBlock[]): Draft[] {
  const keys = new Map(blocks.map((block) => [locationKey(block.change), block.id]));
  return migration.changes.map((group, index) => {
    const lists = emptyLists();
    for (const list of CHANGE_LISTS)
      for (const [at, item] of (group[list] ?? []).entries()) {
        const key = keys.get(locationKey({ group: index, list, index: at }));
        lists[list].push({ item, ...optional('key', key) });
      }
    const own = keys.get(locationKey({ group: index, list: group.delete === true ? 'delete' : 'new', index: 0 }));
    return { head: headOf(group), lists, ...optional('key', own) };
  });
}

function valueItem(item: Item): ValueItem {
  /* v8 ignore next -- value lists hold items with values */
  return { path: item.path, value: item.value ?? null, ...optional('note', item.note) };
}

function renameItem(item: Item): RenameItem {
  /* v8 ignore next -- rename lists hold items with a new name */
  return { path: item.path, to: item.to ?? '', ...optional('note', item.note) };
}

function groupOf(draft: Draft): ChangeGroup {
  const lists = draft.lists;
  const items = (list: ChangeListName) => lists[list].map((keyed) => keyed.item);
  return {
    ...draft.head,
    ...(lists.rename.length === 0 ? {} : { rename: items('rename').map(renameItem) }),
    ...(lists.remove.length === 0
      ? {}
      : { remove: items('remove').map((item) => ({ path: item.path, ...optional('note', item.note) })) }),
    ...(lists.update.length === 0 ? {} : { update: items('update').map(valueItem) }),
    ...(lists.add.length === 0 ? {} : { add: items('add').map(valueItem) }),
  };
}

function isEmpty(draft: Draft): boolean {
  const none = CHANGE_LISTS.every((list) => draft.lists[list].length === 0);
  return none && draft.head.new !== true && draft.head.delete !== true;
}

/** The groups of the drafts (empty ones dropped) and the blocks of `seeds` located at the items holding their ids. */
export function buildChanges(
  drafts: readonly Draft[],
  seeds: ReadonlyMap<string, BlockSeed>,
): { readonly changes: ChangeGroup[]; readonly conflict: ConflictBlock[] } {
  const kept = drafts.filter((draft) => !isEmpty(draft));
  const conflict: ConflictBlock[] = [];
  const place = (key: string | undefined, change: ChangeLocation): void => {
    const seed = key === undefined ? undefined : seeds.get(key);
    if (seed !== undefined) conflict.push({ ...seed, change });
  };
  for (const [group, draft] of kept.entries()) {
    place(draft.key, { group, list: draft.head.delete === true ? 'delete' : 'new', index: 0 });
    for (const list of CHANGE_LISTS)
      for (const [index, keyed] of draft.lists[list].entries()) place(keyed.key, { group, list, index });
  }
  return { changes: kept.map(groupOf), conflict };
}
