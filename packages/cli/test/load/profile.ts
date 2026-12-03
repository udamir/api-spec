/** The contract between the load profiles, the harness and the budgets. */
import type { Migration } from '../../src/migrate/index.ts';
import type { JsonObject } from '../../src/util/index.ts';

export const SCALES = ['smoke', 'full'] as const;
export type Scale = (typeof SCALES)[number];

export const PROFILE_NAMES = [
  'many-operations',
  'many-files',
  'huge-operation',
  'many-changes',
  'wide-cascade',
  'deep-cascade',
  'many-issues',
  'long-history',
] as const;
export type ProfileName = (typeof PROFILE_NAMES)[number];

/** Steps the harness runs today. */
export const STEP_NAMES = [
  'init',
  'migration-apply',
  'check',
  'check-md',
  'check-sarif',
  'fix-plan',
  'bundle',
  'diff',
  'changelog',
  'verify-history',
  'migration-capture',
  'migration-tidy',
  'rebase',
  'merge-file',
] as const;
export type StepName = (typeof STEP_NAMES)[number];

/**
 * Steps registered for a profile but waiting for their command (reported as `it.todo`). None today: `rebase`, the
 * last one, runs since `aspec rebase` exists.
 */
export type PendingStep = string;
export const PENDING_STEPS: readonly PendingStep[] = [];

/**
 * What the harness does after init, unmeasured:
 * - `none`: nothing is committed; the profile's migrations are written as authored files;
 * - `branch`: the tree is committed on `main` (the init commit), branch `feature` is checked out and the profile's
 *   migration is written open on it with `base:` the init commit (the ticket branch of MCD §5);
 * - `merged`: the tree is committed on `main` and every migration is applied in order and committed, one commit each
 *   (the merged history `changelog` and `check --verify-history` read).
 */
export type History = 'none' | 'branch' | 'merged';

/** A textual edit of a tree file after `init` (the many-issues profile plants problems this way). */
export interface TreeEdit {
  readonly file: string;
  readonly find: string;
  readonly replace: string;
  /** Replace every occurrence (default: the first) */
  readonly all?: boolean;
}

/** What a generator produces: the input contract, the migrations, post-init edits and the stated shape. */
export interface Generated {
  /** The OpenAPI 3.1 document `aspec init` imports */
  readonly input: JsonObject;
  /** Migration files written into `migrations/` after init */
  readonly migrations: readonly Migration[];
  /** Edits applied to the tree after init */
  readonly edits: readonly TreeEdit[];
  /** Tree files the migrations and edits address; the harness verifies init created them */
  readonly expectedFiles: readonly string[];
  /** The shape in numbers (endpoints, schemas, …), recorded with the results */
  readonly shape: Readonly<Record<string, number>>;
}

export interface Profile {
  readonly name: ProfileName;
  /** What the profile stresses (SCENARIO.md, Load profiles) */
  readonly stresses: string;
  generate(scale: Scale): Generated;
  /** Steps it runs, in order (default: init, check, fix-plan, bundle, merge-file) */
  readonly steps?: readonly StepName[];
  /** Exit codes the steps are expected to end with (default 0) */
  readonly exits?: Partial<Readonly<Record<StepName, number>>>;
  /** Steps registered as pending until their command exists */
  readonly pending: readonly PendingStep[];
  /** The history set up after init (default `none`) */
  readonly history?: History;
  /** The tree file `migration capture` edits (default: the first expected file) */
  readonly captureFile?: string;
}

export const DEFAULT_STEPS: readonly StepName[] = ['init', 'check', 'fix-plan', 'bundle', 'merge-file'];
