/**
 * What the review commands need from the apply engine, injected by the CLI (`migrate`'s `expectedTreeStore` and
 * `rangeRecordedChanges`): the expected tree of a migration (its base tree with the migration applied) and the
 * recorded-change verification (RV-016). Without them `diff --migration` reports IN-006 `not-available` and the diff
 * says the verification was not computed (also for `--migration`, whose head is the expected tree itself).
 */
import type { Migration } from '../migrate/index.ts';
import type { Finding } from '../report/index.ts';
import type { FileStore } from '../store/index.ts';

export interface ExpectedTreeInput {
  /** Repository directory */
  readonly cwd: string;
  /** The migration's base tree (the commit `base:` names, else HEAD) */
  readonly base: FileStore;
  readonly migration: Migration;
}

/** The base tree with the migration applied (MCD: the expected tree). */
export type ExpectedTreeProvider = (input: ExpectedTreeInput) => Promise<FileStore>;

export interface RecordedInput {
  readonly cwd: string;
  /** The base revision as given */
  readonly base: string;
  /** The head revision as given; `undefined` for the working tree */
  readonly head?: string;
  /** Tags of the migrations in the range, in merge order */
  readonly migrations: readonly string[];
}

/** RV-016 findings: tree changes the migrations of the range do not produce. */
export type RecordedChangeCheck = (input: RecordedInput) => Promise<readonly Finding[]>;

export interface ReviewHooks {
  readonly expectedTree?: ExpectedTreeProvider;
  readonly recordedChanges?: RecordedChangeCheck;
}
