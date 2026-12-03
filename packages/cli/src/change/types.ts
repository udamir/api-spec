/**
 * Types of the `change` module (AD §9.7): the replay of a migration on a moved target, its outcomes per change, the
 * rebase state kept under `.aspec/rebase.json`, and the resolution choices of `aspec resolve`.
 */
import type { ChangeGroup, ConflictBlock, ConflictKind, Migration } from '../migrate/index.ts';
import type { ChangeListName } from '../revision/index.ts';
import type { Json } from '../util/index.ts';

/** The replay cases that need no person (AD §9.7): applied, followed a rename, already there, independent, re-copied. */
export type ReplayCase = 'R1' | 'R2' | 'R3' | 'R4' | 'R5';

/** What happened to one change of the migration on the target. */
export interface ReplayNote {
  readonly case: ReplayCase;
  /** File as the migration names it after the replay */
  readonly file: string;
  /** Change path after the replay (`''` for a file-level change) */
  readonly path: string;
  /** The list of the change (`new` and `delete` for file-level changes) */
  readonly list: ChangeListName | 'new' | 'delete';
  /** File and path as the migration named them before (R2) */
  readonly from?: { readonly file: string; readonly path: string };
  /** The target migration that made the rename (R2), already made the change (R3) or changed the element (R4, R5) */
  readonly targetMigration?: string;
}

/** A file move the target's migrations made since the base: a root rename or an endpoint move. */
export interface FileMove {
  readonly kind: 'move';
  readonly from: string;
  readonly to: string;
  readonly tag: string;
}

/** A key rename the target's migrations made since the base (`rename` with a non-empty path). */
export interface KeyRename {
  readonly kind: 'key';
  readonly file: string;
  readonly path: string;
  readonly to: string;
  readonly tag: string;
}

/** A node a target migration changed (for attributing conflicts), in the file's name at that time. */
export interface TouchedNode {
  readonly kind: 'touch';
  readonly file: string;
  readonly path: string;
  readonly tag: string;
}

/** What the target's migrations did since the base, in order. */
export type TargetEvent = FileMove | KeyRename | TouchedNode;

/** The replayed migration: groups rewritten and replayed, conflicts open, notes for what needed no person. */
export interface Replayed {
  readonly migration: Migration;
  readonly conflicts: readonly ConflictBlock[];
  readonly notes: readonly ReplayNote[];
}

/** A conflict before its location in the replayed migration is known. */
export interface PendingConflict {
  readonly kind: ConflictKind;
  readonly file: string;
  readonly path: string;
  readonly base?: Json;
  readonly target?: Json;
  readonly migration?: Json;
  readonly note?: string;
}

/** A group of the replayed migration while it is being built: the group and, per item, the conflict it holds. */
export interface DraftGroup {
  readonly group: ChangeGroup;
  /** Conflict ids by item (`<list>/<index>`, or `new`/`delete` for the group itself) */
  readonly keys: ReadonlyMap<string, string>;
}

/** How a conflict is resolved (`aspec resolve <id> --take … | --value-file … | --drop`). */
export type Choice =
  | { readonly take: 'target' }
  | { readonly take: 'migration' }
  | { readonly take: 'drop' }
  | { readonly take: 'value'; readonly value: Json };

export type Strategy = 'rebase' | 'merge';

export const STRATEGIES: readonly Strategy[] = ['rebase', 'merge'];

/** The phase of a rebase in progress: waiting for resolutions, or the tree written and the commit not yet on the branch. */
export type RebasePhase = 'conflicts' | 'commit';

/** `.aspec/rebase.json`: what `--continue` and `--abort` need. */
export interface RebaseState {
  readonly phase: RebasePhase;
  /** The open migration file */
  readonly migration: string;
  readonly target: { readonly ref: string; readonly commit: string };
  /** The migration's base before the rebase */
  readonly base: string;
  /** The branch head before the rebase */
  readonly head: string;
  /** The branch ref HEAD points to (`refs/heads/<name>`) */
  readonly branch: string;
  readonly strategy: Strategy;
  /** The bytes of files before the rebase that differ from the head commit, and of the migration file (base64) */
  readonly saved: ReadonlyMap<string, Uint8Array | null>;
  /** The commit the rebase made (phase `commit`) */
  readonly commit?: string;
}
