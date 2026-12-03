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
export const STEP_NAMES = ['init', 'check', 'check-md', 'check-sarif', 'fix-plan', 'bundle', 'merge-file'] as const;
export type StepName = (typeof STEP_NAMES)[number];

/** Steps registered for a profile but waiting for their command (reported as `it.todo`). */
export const PENDING_STEPS = [
  'migration apply',
  'migration capture',
  'migration tidy',
  'diff',
  'changelog',
  'rebase',
  'check --verify-history',
] as const;
export type PendingStep = (typeof PENDING_STEPS)[number];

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
}

export const DEFAULT_STEPS: readonly StepName[] = ['init', 'check', 'fix-plan', 'bundle', 'merge-file'];
