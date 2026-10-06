/**
 * Migration types (Migrations design §3, §4, §6.2, §7.4).
 */
import type { Prim } from '../change/state.ts';

/** An explicit precondition or resolution target: an element of a tree file by identity path. */
export interface ElementAddr { file: string; path: string }
export interface Expect extends ElementAddr { value: unknown }
export interface Override extends ElementAddr { value: unknown }

export type ConflictKind = 'K1' | 'K2' | 'K3' | 'K4' | 'K5';

/** A conflict of a realignment (§7.2), written into the conflicted operation (§7.4). */
export interface ConflictBlock {
  id: string;
  kind: ConflictKind;
  file?: string;
  path?: string;
  base?: unknown;
  main?: unknown;
  branch?: unknown;
  /** the `main` migration (sequence and ID) that changed the element */
  against?: string;
  ticket?: string;
  endpoints?: string[];
  rule?: string;
  detail?: string;
  /** the author's choice when editing the block by hand: `main`, `branch`, or a merged `value` */
  take?: 'main' | 'branch';
  value?: unknown;
}

/** One authored change: `{ id, <operation>: args, expect?, skip?, override?, conflict? }`. */
export interface Change {
  id: string;
  op: string;
  args: Record<string, unknown>;
  expect?: Expect[];
  skip?: ElementAddr[];
  override?: Override[];
  conflict?: ConflictBlock;
}

export interface Rebased { change: string; reason: 'already-applied' | 'retargeted' | 'merged' | 'versioned-from-current'; against?: string; detail?: string }
export interface Resolution { change: string; conflict: string; choice: 'main' | 'branch' | 'value' | 'retarget' | 'version'; against?: string }

/** Intents recorded in the normalized form; rebase follows them (§7.2 R2, R5). */
export type Intent =
  | { kind: 'rename-entity'; from: string; to: string }
  | { kind: 'fork-entity'; from: string; to: string }
  | { kind: 'rename-field'; entity: string; from: string; to: string }
  | { kind: 'move-endpoint'; from: string; to: string; fromFile: string; toFile: string; fromOp: string; toOp: string }
  | { kind: 'version-endpoint'; from: string; to: string; fromFile: string; toFile: string; fromOp: string; toOp: string }
  | { kind: 'rename-view'; from: string; to: string }
  | { kind: 'move-file'; from: string; to: string };

/** A change in the internal change model (§4): the operation as written plus its primitive effect. */
export interface NormChange {
  id: string;
  op: string;
  args: Record<string, unknown>;
  prims: Prim[];
  intents?: Intent[];
}

export interface AppliedMeta {
  seq: string;
  /** the base the migration was applied on (previous sequence number) */
  base: string;
  /** the merge commit that brought the migration to `main` */
  mergeCommit?: string;
  /** digest of the tree after applying */
  treeDigest: string;
}

export interface Migration {
  migration: string;
  ticket: string;
  title: string;
  /** last applied sequence number (`000141`) or, while `main` has one, a pending migration ID (§12.4 X4) */
  base: string;
  requires?: string[];
  kind?: 'api' | 'baseline' | 'policy';
  changes: Change[];
  rebased?: Rebased[];
  resolutions?: Resolution[];
  applied?: AppliedMeta;
  normalized?: NormChange[];
  /** derived values written by the applier (§6.4), as primitives on the tree after the changes */
  derived?: Prim[];
  /** baseline only: digest and commit of the tree when migrations started (§9.3); optional embedded snapshot */
  baseline?: { treeDigest: string; commit?: string; files?: Record<string, string> };
}

export interface ChangelogEntry {
  seq: string;
  migration: string;
  ticket: string;
  title: string;
  kind?: string;
  mergeCommit?: string;
  /** SHA-256 of the applied migration file (MI-008) */
  sha256: string;
  treeDigest: string;
  elements: string[];
  endpoints?: string[];
  breaking?: string[];
  deprecated?: string[];
  removed?: string[];
}

export interface Changelog { format: 1; entries: ChangelogEntry[] }

export interface MigrateConfig {
  perBranch: number;
  alignment: 'strict' | 'overlap';
  lowLevel: 'allow' | 'review';
  applyTimeoutMinutes: number;
  commitPerMigration: boolean;
  archiveBefore?: string;
  ticketPattern: string;
  branchPattern: string;
  versionPattern: string;
  /** examples rules (MI-007) */
  examples: boolean;
}

export const DEFAULT_CONFIG: MigrateConfig = {
  perBranch: 1,
  alignment: 'strict',
  lowLevel: 'allow',
  applyTimeoutMinutes: 30,
  commitPerMigration: true,
  ticketPattern: '^[A-Z][A-Z0-9]+-\\d+$',
  branchPattern: '(?<ticket>[A-Z][A-Z0-9]+-\\d+)',
  versionPattern: 'v(\\d+)',
  examples: true,
};
