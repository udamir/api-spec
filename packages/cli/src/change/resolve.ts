/**
 * Resolving a rebase conflict in the migration (AD §9.7 step 4, §12.4): `--take target` and `--drop` drop the change
 * (for K3, `--take target` retargets the group onto the endpoint file that exists), `--take migration` writes the
 * migration's value against the target's node, `--value-file` writes a chosen value. K4 and K5 do not offer
 * `--take migration`: they come from blocking findings of the gate, which would refuse the change kept as it is
 * again on `--continue`. The block leaves `conflict:` and the decision is recorded under `resolutions:` (a repeated id replaces
 * the earlier record), so the diff and the changelog show it.
 */
import type { ConflictBlock, Migration, Resolution, ResolutionTake } from '../migrate/index.ts';
import type { ChangeListName } from '../revision/index.ts';
import { getString, isJsonObject, optional, type Json } from '../util/index.ts';
import { renamedPath } from './classify.ts';
import { buildChanges, draftsOf, type BlockSeed, type Draft, type Item, type KeyedItem } from './draft.ts';
import { withoutFragments } from './nodes.ts';
import type { Choice } from './types.ts';

export type ResolveOutcome =
  | { readonly ok: true; readonly migration: Migration; readonly resolution: Resolution }
  | { readonly ok: false; readonly template: 'unknown-id' | 'not-applicable' };

const ALL: readonly ResolutionTake[] = ['target', 'migration', 'value', 'drop'];
/** K4/K5 on an item: the change cannot be kept as it is (the gate refuses it), only replaced or dropped */
const REPLACE_OR_DROP: readonly ResolutionTake[] = ['target', 'value', 'drop'];
const DROP_ONLY: readonly ResolutionTake[] = ['target', 'drop'];

function groupLevel(block: ConflictBlock): boolean {
  return block.change.list === 'new' || block.change.list === 'delete';
}

/** The choices a conflict offers. */
export function offeredChoices(block: ConflictBlock): readonly ResolutionTake[] {
  if (block.kind === 'K4' || block.kind === 'K5') return groupLevel(block) ? DROP_ONLY : REPLACE_OR_DROP;
  if (block.change.list === 'delete') return ['target', 'migration', 'drop'];
  if (block.change.list === 'new' || (block.change.list === 'rename' && block.path === '')) return DROP_ONLY;
  return ALL;
}

type Made = { readonly list: ChangeListName; readonly item: Item };

/** The items that set the node at `path` to `value` (absent: removed) on a target where it is `present`. */
function setNode(path: string, value: Json | undefined, present: boolean): Made[] {
  if (value === undefined) return present ? [{ list: 'remove', item: { path } }] : [];
  return [{ list: present ? 'update' : 'add', item: { path, value: withoutFragments(value) } }];
}

/** The items a chosen value turns a conflicting item into (a rename: the value at the new name, the source removed). */
function chosenItems(block: ConflictBlock, keyed: KeyedItem, value: Json | undefined): Made[] {
  const present = block.target !== undefined;
  if (block.change.list !== 'rename') return setNode(keyed.item.path, value, present);
  /* v8 ignore next -- rename items have a new name */
  const dest = renamedPath(keyed.item.path, keyed.item.to ?? '');
  const source: Made[] = block.kind === 'K1' ? [{ list: 'remove', item: { path: keyed.item.path } }] : [];
  return [...setNode(dest, value, present), ...source];
}

/** The items that replace a conflicting item: none (dropped), or the chosen value's or the migration's. */
function replacement(block: ConflictBlock, keyed: KeyedItem, choice: Choice): Made[] {
  if (choice.take === 'target' || choice.take === 'drop') return [];
  return chosenItems(block, keyed, choice.take === 'value' ? choice.value : block.migration);
}

/** Replaces the item a block keys; `false` when the block's location holds no such item. */
function resolveItem(draft: Draft, block: ConflictBlock, choice: Choice): boolean {
  const name = block.change.list;
  /* v8 ignore next -- group-level blocks are resolved as groups */
  if (name === 'new' || name === 'delete') return false;
  const list = draft.lists[name];
  const index = list.findIndex((keyed) => keyed.key === block.id);
  const keyed = list[index];
  if (keyed === undefined) return false;
  list.splice(index, 1);
  for (const made of replacement(block, keyed, choice)) draft.lists[made.list].push({ item: made.item });
  return true;
}

function clear(draft: Draft): void {
  draft.head = { file: draft.head.file };
  for (const list of Object.values(draft.lists)) list.splice(0, list.length);
}

/** The endpoint file a K3 block found on the target. */
function existingFile(block: ConflictBlock): string | undefined {
  const target = block.target;
  return target !== undefined && isJsonObject(target) ? getString(target, 'file') : undefined;
}

/** Resolves a conflict on a group: kept (`migration`), retargeted (K3 `target`), or dropped. */
function resolveGroup(draft: Draft, block: ConflictBlock, choice: Choice): boolean {
  if (draft.key !== block.id) return false;
  delete draft.key;
  if (choice.take === 'migration') return true;
  const existing = existingFile(block);
  if (block.kind === 'K3' && choice.take === 'target' && existing !== undefined) {
    draft.head = { file: existing, ...optional('note', draft.head.note) };
    return true;
  }
  clear(draft);
  return true;
}

function applyChoice(drafts: readonly Draft[], block: ConflictBlock, choice: Choice): boolean {
  const draft = drafts[block.change.group];
  if (draft === undefined) return false;
  return groupLevel(block) ? resolveGroup(draft, block, choice) : resolveItem(draft, block, choice);
}

function resolutionOf(block: ConflictBlock, choice: Choice): Resolution {
  return {
    id: block.id,
    kind: block.kind,
    file: block.file,
    path: block.path,
    take: choice.take,
    ...(choice.take === 'value' ? { value: withoutFragments(choice.value) } : {}),
    ...optional('targetMigration', block.targetMigration),
    ...optional('note', block.note),
  };
}

function seedOf(block: ConflictBlock): BlockSeed {
  const { change: _change, ...seed } = block;
  return seed;
}

/** Applies a choice to the open conflict `id` of a migration. */
export function resolveConflict(migration: Migration, id: string, choice: Choice): ResolveOutcome {
  const open = migration.conflict ?? [];
  const block = open.find((item) => item.id === id);
  if (block === undefined) return { ok: false, template: 'unknown-id' };
  if (!offeredChoices(block).includes(choice.take)) return { ok: false, template: 'not-applicable' };
  const drafts = draftsOf(migration, open);
  if (!applyChoice(drafts, block, choice)) return { ok: false, template: 'unknown-id' };
  const others = open.filter((item) => item.id !== id);
  const { changes, conflict } = buildChanges(drafts, new Map(others.map((item) => [item.id, seedOf(item)])));
  const resolution = resolutionOf(block, choice);
  const resolutions = [...(migration.resolutions ?? []).filter((item) => item.id !== id), resolution];
  const { conflict: _open, ...rest } = migration;
  const remaining = conflict.length === 0 ? {} : { conflict };
  return { ok: true, migration: { ...rest, changes, ...remaining, resolutions }, resolution };
}
