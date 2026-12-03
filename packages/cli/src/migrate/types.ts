/**
 * The migration file (AD §6.2, §6.6, §9.7 step 4; MCD §5, §6): the authored description of one ticket's change.
 */
import type { ChangeListName, ChangeLists } from '../revision/index.ts';
import type { Json } from '../util/index.ts';

/** One file's changes (AD §6.2): `file` and the lists, or a new file (`new: true` with `content` or `from`), or `delete: true`. */
export interface ChangeGroup extends ChangeLists {
  /** Repository path of the file (for a model file the paths are under its version key) */
  readonly file: string;
  readonly new?: true;
  /** For `new: true`: copy this file (references rewritten for the new location); the lists then apply to the copy */
  readonly from?: string;
  /** For `new: true`: the file's content (without derived values) */
  readonly content?: Json;
  readonly delete?: true;
  readonly note?: string;
}

/** Rebase conflict kinds (AD §9.7): K1 different values, K2 deleted on one side, K3 version exists, K4 rule broken together, K5 breaking for a published endpoint. */
export type ConflictKind = 'K1' | 'K2' | 'K3' | 'K4' | 'K5';

export const CONFLICT_KINDS: readonly ConflictKind[] = ['K1', 'K2', 'K3', 'K4', 'K5'];

/** The change a conflict or resolution is about: group index, list and item index. */
export interface ChangeLocation {
  readonly group: number;
  readonly list: ChangeListName | 'new' | 'delete';
  readonly index: number;
}

/**
 * An open conflict of a rebase (AD §9.7 step 4): the three values (an absent member means the node is absent on that
 * side), the target migration that caused it and the affected endpoints. Its id is stable across repeated rebases.
 */
export interface ConflictBlock {
  readonly id: string;
  readonly kind: ConflictKind;
  readonly file: string;
  readonly path: string;
  readonly change: ChangeLocation;
  /** The value at the old base */
  readonly base?: Json;
  /** The value on the target */
  readonly target?: Json;
  /** The value the migration writes */
  readonly migration?: Json;
  /** Tag of the target migration that caused the conflict */
  readonly targetMigration?: string;
  /** Routes of the endpoints the conflict reaches */
  readonly endpoints?: readonly string[];
  readonly note?: string;
}

/** How a conflict was resolved: the target's value, the migration's, an explicit value, or the change dropped. */
export type ResolutionTake = 'target' | 'migration' | 'value' | 'drop';

export const RESOLUTION_TAKES: readonly ResolutionTake[] = ['target', 'migration', 'value', 'drop'];

/** A recorded resolution (AD §9.7 step 4), shown by the diff and the changelog. */
export interface Resolution {
  readonly id: string;
  readonly kind: ConflictKind;
  readonly file: string;
  readonly path: string;
  readonly take: ResolutionTake;
  /** The chosen value for `take: value` */
  readonly value?: Json;
  readonly targetMigration?: string;
  readonly note?: string;
}

export interface Migration {
  /** Equal to `tag` and to the file name */
  readonly migration: string;
  readonly tag: string;
  readonly title: string;
  /** The target commit the migration was last applied on (written by apply and rebase) */
  readonly base?: string;
  readonly changes: readonly ChangeGroup[];
  readonly conflict?: readonly ConflictBlock[];
  readonly resolutions?: readonly Resolution[];
}
