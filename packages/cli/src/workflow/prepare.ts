/**
 * `aspec prepare --target <ref>` (AD §9.5, §13.4) in one transaction:
 * 1. mergeability: the target changed a file the migration or its cascade touches since the base → RV-009, next
 *    `aspec rebase --target <ref>`; the target moved only elsewhere → the base becomes the target tip and the migration
 *    is re-applied there (versions follow the target's), and the files outside the tree the target changed are taken
 *    from the target;
 * 2. apply when the working tree is not the expected tree (uncaptured edits refuse with RV-016, as apply does);
 * 3. `check --strict` of the prepared tree (RV-016 included, through the check hook); any blocking finding stops;
 * 4. the MR reports into `.aspec/mr/`;
 * 5. the commit of the migration and the tree with the trailers `Aspec-Tag` and `Aspec-Target` and the target tip as
 *    a second parent (unless HEAD already contains it), then the ref moves.
 * While `aspec rebase` is in progress (`.aspec/rebase.json`) prepare refuses: with the open conflict blocks (RV-020,
 * exit 7, next `aspec conflicts`) while any is open, else with RB-003 `in-progress` (next `aspec rebase --continue`). An empty migration
 * is refused (MN-008). On a prepared branch whose migration and target did not change nothing is
 * written or committed (`up-to-date`); `applied` says whether anything besides `.aspec/` (the reports, the record) was
 * written.
 */
import type { Manifest } from '../layout/index.ts';
import {
  APPLIED_RECORD,
  MIGRATE_REGISTRY,
  PREPARE_TRAILERS,
  appliedRecordText,
  computeExpected,
  conflictFindings,
  isExpectedPath,
  layoutOf,
  openMigration,
  preparedFiles,
  preparedState,
  rebaseInProgress,
  resolveTarget,
  stagedGate,
  targetMoved,
  uncapturedFiles,
  unrecordedFinding,
  writeMigration,
  type Expected,
  type ExpectedOk,
  type OpenMigration,
  type Target,
} from '../migrate/index.ts';
import { CORE_REGISTRY, createFinding, type Finding, type Report, type RuleRegistry } from '../report/index.ts';
import type { DiffReport } from '../review/index.ts';
import { FsStore, type FileStore } from '../store/index.ts';
import { OverlayStore, runTransaction, type TransactionResult } from '../txn/index.ts';
import { optional, sha256 } from '../util/index.ts';
import { mergeBase, resolveReferenceDate, resolveRef, restoreModes, type GitContext } from '../vcs/index.ts';
import { carriedFiles } from './carry.ts';
import { commitPrepared, identityAt, landPrepared } from './commit.ts';
import { mrFiles, type RenderReport } from './reports.ts';

export interface PrepareHooks {
  /** `check --strict` of a store (the prepared tree) with the target for RV-009 and the reference date */
  readonly check: (store: FileStore, target: Target) => Promise<Report>;
  readonly render: RenderReport;
}

export interface PrepareInput {
  readonly root: string;
  readonly git: GitContext;
  readonly manifest: Manifest;
  /** `--target` (default: the upstream, else `origin/HEAD`) */
  readonly target?: string;
  /** `--migration <file>` */
  readonly file?: string;
  readonly rules: RuleRegistry;
  readonly clock: () => Date;
  readonly hooks: PrepareHooks;
}

export type PrepareStatus = 'prepared' | 'up-to-date' | 'refused';

export interface PrepareOutcome {
  readonly status: PrepareStatus;
  readonly findings: readonly Finding[];
  readonly next: string;
  readonly target?: Target;
  readonly migration?: OpenMigration;
  /** The migration's base before prepare */
  readonly base?: string;
  /** The tree, the migration file or other files of the branch were written */
  readonly applied: boolean;
  readonly commit?: string;
  /** The report files written (repository paths) */
  readonly reports: readonly string[];
  readonly check?: Report;
  readonly diff?: DiffReport;
  readonly transaction?: TransactionResult;
}

interface Refusal {
  readonly findings: readonly Finding[];
  readonly next: string;
  readonly target?: Target;
  readonly migration?: OpenMigration;
  readonly check?: Report;
}

function refused(refusal: Refusal): PrepareOutcome {
  return { status: 'refused', applied: false, reports: [], ...refusal };
}

type Step<T> = ({ readonly ok: true } & T) | { readonly ok: false; readonly refusal: Refusal };

/** The target and the open migration (MN-008 when it has no changes). */
async function opened(input: PrepareInput): Promise<Step<{ target: Target; open: OpenMigration }>> {
  const target = await resolveTarget(input.git, input.target);
  if (target === undefined) {
    const finding = createFinding(CORE_REGISTRY.require('IN-006'), {
      template: 'invalid-option',
      actual: ['--target'],
    });
    return { ok: false, refusal: { findings: [finding], next: 'aspec prepare --target <ref>' } };
  }
  const store = new FsStore(input.root);
  const open = await openMigration({ store, git: input.git, target, ...optional('file', input.file) });
  if (!open.ok) return { ok: false, refusal: { findings: open.findings, next: 'aspec migration status', target } };
  if (open.migration.changes.length > 0) return { ok: true, target, open };
  const empty = createFinding(MIGRATE_REGISTRY.require('MN-008'), { template: 'empty', file: open.file, pointer: '' });
  return { ok: false, refusal: { findings: [empty], next: `edit ${open.file}`, target, migration: open } };
}

function targetChanged(files: readonly string[], target: Target): Finding[] {
  return files.map((file) =>
    createFinding(MIGRATE_REGISTRY.require('RV-009'), {
      template: 'target-changed',
      file,
      pointer: '',
      command: `aspec rebase --target ${target.ref}`,
    }),
  );
}

/** The expected tree on the current base, refused on uncaptured edits (RV-016) or files the target changed (RV-009). */
async function mergeable(
  input: PrepareInput,
  open: OpenMigration,
  target: Target,
): Promise<Step<{ expected: ExpectedOk }>> {
  const { git, root, manifest } = input;
  const context = { target, migration: open };
  const expected = await computeExpected({ git, migration: open.migration, file: open.file, manifest });
  if (!expected.ok)
    return { ok: false, refusal: { ...context, findings: expected.findings, next: `edit ${open.file}` } };
  const uncaptured = await uncapturedFiles({ git, root, manifest, file: open.file, expected });
  if (uncaptured.length > 0) {
    const findings = uncaptured.map((file) =>
      unrecordedFinding({ file, template: expected.files.has(file) ? 'changed' : 'added' }),
    );
    return { ok: false, refusal: { ...context, findings, next: 'aspec migration capture' } };
  }
  const moved = await targetMoved({ git, expected, target });
  if (moved.length === 0) return { ok: true, expected };
  const findings = targetChanged(moved, target);
  return { ok: false, refusal: { ...context, findings, next: `aspec rebase --target ${target.ref}` } };
}

interface Prepared {
  readonly target: Target;
  readonly open: OpenMigration;
  readonly expected: ExpectedOk;
  /** Files outside the tree taken from the target */
  readonly carried: ReadonlyMap<string, Uint8Array | null>;
}

/**
 * Where the carried files are measured from: the merge base of HEAD and the target tip, as a merge of the two would
 * (HEAD may lack the tip even when the migration is based on it); the migration's base for unrelated histories.
 */
async function carryBase(git: GitContext, open: OpenMigration, target: Target): Promise<string> {
  const base = (await mergeBase(git, 'HEAD', target.commit)) ?? open.migration.base;
  /* v8 ignore next -- the expected tree was computed, so the migration had a base */
  return base ?? '';
}

/** The migration based on the tip: the same when it is, else re-based and re-applied there. */
async function rebased(
  input: PrepareInput,
  step: { open: OpenMigration; expected: ExpectedOk; target: Target },
): Promise<{ open: OpenMigration; expected: Expected }> {
  const { open, target } = step;
  if (open.migration.base === target.commit) return { open, expected: step.expected };
  const migration = { ...open.migration, base: target.commit };
  const moved: OpenMigration = { ...open, migration, text: writeMigration(migration, open.text) };
  const expected = await computeExpected({ git: input.git, migration, file: open.file, manifest: input.manifest });
  return { open: moved, expected };
}

/**
 * The migration on the target tip (re-based and re-applied unless the base is the tip), and every file outside the
 * tree the target changed since its merge base with HEAD, taken from the target: the prepare commit gets the tip as a
 * parent whenever HEAD lacks it, so its tree must hold those changes or a merge would revert them.
 */
async function onTarget(
  input: PrepareInput,
  step: { open: OpenMigration; expected: ExpectedOk; target: Target },
): Promise<Step<{ prepared: Prepared }>> {
  const { target } = step;
  const { open, expected } = await rebased(input, step);
  const context = { target, migration: open };
  if (!expected.ok)
    return { ok: false, refusal: { ...context, findings: expected.findings, next: `edit ${open.file}` } };
  const layout = layoutOf(input.manifest);
  const carried = await carriedFiles({
    git: input.git,
    root: input.root,
    base: await carryBase(input.git, step.open, target),
    target: target.commit,
    covered: (path) => path === open.file || isExpectedPath(path, layout),
  });
  if (carried.conflicts.length === 0) return { ok: true, prepared: { target, open, expected, carried: carried.files } };
  const findings = targetChanged(carried.conflicts, target);
  return { ok: false, refusal: { ...context, findings, next: `aspec rebase --target ${target.ref}` } };
}

async function put(store: OverlayStore, path: string, bytes: Uint8Array | null): Promise<void> {
  if (bytes === null) await store.remove(path);
  else await store.write(path, bytes);
}

/** The prepared tree staged over the working tree: the migration, the expected tree, the carried files, the record. */
async function stageTree(prepared: Prepared, staged: OverlayStore, input: PrepareInput): Promise<void> {
  const { open, expected } = prepared;
  const layout = layoutOf(input.manifest);
  await staged.write(open.file, open.text);
  for (const [path, bytes] of expected.files) await staged.write(path, bytes);
  for (const path of await staged.list())
    if (isExpectedPath(path, layout) && !expected.files.has(path)) await staged.remove(path);
  for (const [path, bytes] of prepared.carried) await put(staged, path, bytes);
  await staged.write(APPLIED_RECORD, appliedRecordText(open, expected));
}

/** Writes the staged changes in one journaled transaction gated on the expected tree. */
async function write(input: PrepareInput, prepared: Prepared, staged: OverlayStore, text: string) {
  const changes = await staged.changes();
  return runTransaction({
    root: input.root,
    command: 'prepare',
    mode: 'migration',
    stage: async (overlay) => {
      for (const change of changes) await put(overlay, change.path, change.bytes);
    },
    gate: stagedGate(prepared.expected, layoutOf(input.manifest)),
    inputs: new Map([[prepared.open.file, sha256(text)]]),
    write: true,
  });
}

/** The prepare commit made, not landed yet: the ref moves only after the transaction wrote the working tree. */
interface Made {
  readonly head: string;
  readonly commit: string;
  readonly paths: readonly string[];
}

/**
 * The commit of the prepared tree, made before anything is written (so a failure leaves the working tree as it was),
 * unless HEAD is already the prepare commit of this migration for the target tip; the target tip becomes the second
 * parent unless HEAD already contains it. `undefined` when nothing is committed.
 */
async function commitStep(input: PrepareInput, prepared: Prepared): Promise<Made | undefined> {
  const { git } = input;
  const { target, open, expected } = prepared;
  const head = await resolveRef(git, 'HEAD');
  const layout = layoutOf(input.manifest);
  const state = await preparedState({ git, head, expected, migration: open, target, layout, others: prepared.carried });
  if (state.prepared) return undefined;
  const all = new Map([...prepared.carried, ...preparedFiles(expected, open)]);
  const date = await resolveReferenceDate({ git, target: target.commit, clock: input.clock });
  const commit = await commitPrepared({
    git,
    head,
    files: new Map(state.paths.map((path) => [path, all.get(path) ?? null])),
    modes: target.commit,
    parents: state.contains ? [head] : [head, target.commit],
    message: `${open.migration.tag}: ${open.migration.title}`,
    trailers: [
      { key: PREPARE_TRAILERS.tag, value: open.migration.tag },
      { key: PREPARE_TRAILERS.target, value: target.commit },
    ],
    identity: await identityAt(git, date.date),
  });
  return { head, commit, paths: state.paths };
}

function writtenOutside(result: TransactionResult): boolean {
  return result.plan.some((item) => !item.path.startsWith('.aspec/'));
}

/** Steps 3 to 5 on the prepared migration. */
async function finish(input: PrepareInput, prepared: Prepared, original: OpenMigration): Promise<PrepareOutcome> {
  const { target, open } = prepared;
  const staged = new OverlayStore(new FsStore(input.root));
  await stageTree(prepared, staged, input);
  const check = await input.hooks.check(staged, target);
  const context = { target, migration: open, check };
  if (check.exit.code !== 0) return refused({ ...context, findings: check.findings, next: 'aspec check --strict' });
  const reports = await mrFiles({
    ...context,
    git: input.git,
    store: staged,
    migration: open.migration,
    rules: input.rules,
    render: input.hooks.render,
  });
  for (const [path, text] of reports.files) await staged.write(path, text);
  const made = await commitStep(input, prepared);
  const transaction = await write(input, prepared, staged, original.text);
  if (transaction.status === 'refused')
    return refused({ ...context, findings: transaction.findings, next: 'aspec prepare' });
  // the carried files were written as bytes: a target executable or symbolic link gets its mode back (AD §9.5)
  await restoreModes(input.git, target.commit, [...prepared.carried.keys()]);
  if (made !== undefined) await landPrepared(input.git, made);
  const commit = made?.commit;
  const applied = writtenOutside(transaction);
  return {
    status: transaction.status === 'committed' || commit !== undefined ? 'prepared' : 'up-to-date',
    findings: transaction.findings,
    next: 'merge',
    ...context,
    ...optional('base', original.migration.base),
    applied,
    ...optional('commit', commit),
    reports: [...reports.files.keys()],
    diff: reports.diff,
    transaction,
  };
}

/** The refusal while a rebase is in progress (RB-003, the open blocks), or `undefined` when none is. */
async function rebasing(input: PrepareInput): Promise<Refusal | undefined> {
  const store = new FsStore(input.root);
  if (!(await rebaseInProgress(store))) return undefined;
  const open = await openMigration({ store, git: input.git, ...optional('file', input.file) });
  const blocks = open.ok ? conflictFindings(open.migration, open.file) : [];
  const migration = open.ok ? { migration: open } : {};
  if (blocks.length > 0) return { findings: blocks, next: 'aspec conflicts', ...migration };
  const state = createFinding(input.rules.require('RB-003'), { template: 'in-progress' });
  return { findings: [state], next: 'aspec rebase --continue', ...migration };
}

/** Runs `prepare`. */
export async function runPrepare(input: PrepareInput): Promise<PrepareOutcome> {
  const rebase = await rebasing(input);
  if (rebase !== undefined) return refused(rebase);
  const start = await opened(input);
  if (!start.ok) return refused(start.refusal);
  const ready = await mergeable(input, start.open, start.target);
  if (!ready.ok) return refused(ready.refusal);
  const moved = await onTarget(input, { open: start.open, expected: ready.expected, target: start.target });
  if (!moved.ok) return refused(moved.refusal);
  return finish(input, moved.prepared, start.open);
}
