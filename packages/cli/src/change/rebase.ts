/**
 * `aspec rebase [--target <ref>] [--strategy rebase|merge] [--continue | --abort]` (AD §9.7): take the target's tree,
 * replay the migration on it (paths through the target's renames), write conflicts into the migration and stop (exit 7),
 * or re-apply on the target tip through the apply engine (versions after the target's, the cascade, `base` = the target
 * tip, the gate with `check`) and commit target tree + applied migration on the branch. The working tree and
 * `.aspec/rebase.json` are written in one transaction per step, so `--continue` and `--abort` always know where they are.
 */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { INVENTORY_FILE, treeFolderOf, type Layout, type Manifest } from '../layout/index.ts';
import {
  APPLIED_RECORD,
  applyToBase,
  layoutOf,
  openMigration,
  parseMigration,
  readBase,
  readMigration,
  resolveTarget,
  uncapturedFiles,
  unrecordedFinding,
  writeMigration,
  type BaseTree,
  type ConflictBlock,
  type ExpectedOk,
  type GateCheck,
  type GateResult,
  type Migration,
  type Target,
} from '../migrate/index.ts';
import type { Finding } from '../report/index.ts';
import { FsStore, GitTreeStore, type FileStore, type WritableStore } from '../store/index.ts';
import { runTransaction, type TransactionResult } from '../txn/index.ts';
import { optional } from '../util/index.ts';
import {
  diffNameStatus,
  lsTree,
  resolveRef,
  restoreModes,
  revParse,
  statusPorcelain,
  type GitContext,
  type StatusEntry,
} from '../vcs/index.ts';
import { branchFiles } from './carry.ts';
import { targetEvents, targetMigrations } from './events.ts';
import { ruleConflicts } from './gate.ts';
import { headRef, moveBranch, rebaseCommit } from './git.ts';
import { conflictFindings, noteFindings, openConflictFindings, rbFinding } from './findings.ts';
import { replayMigration } from './replay.ts';
import { REBASE_STATE, readState, stateJson } from './state.ts';
import type { RebaseState, ReplayNote, Strategy } from './types.ts';

export interface RebaseInput {
  readonly root: string;
  readonly git: GitContext;
  readonly manifest: Manifest;
  /** `--target` (default: the upstream, else `origin/HEAD`) */
  readonly target?: string;
  readonly strategy?: Strategy;
  /** `--migration <file>` */
  readonly migration?: string;
  /** The gate's `check` (without it only RV-006 gates) */
  readonly check?: GateCheck;
}

export type RebaseStatus = 'rebased' | 'conflicts' | 'up-to-date' | 'refused' | 'aborted';

export interface RebaseOutcome {
  readonly status: RebaseStatus;
  readonly findings: readonly Finding[];
  readonly notes: readonly ReplayNote[];
  readonly conflicts: readonly ConflictBlock[];
  readonly state?: RebaseState;
  readonly commit?: string;
  readonly expected?: ExpectedOk;
  readonly gate?: GateResult;
}

const ENCODER = new TextEncoder();

/** The trailer of a rebase commit naming the target tip it was rebased onto (with `Aspec-Tag`). */
export const REBASE_TRAILER = 'Aspec-Rebased-Onto';

function outcome(status: RebaseStatus, extra: Partial<RebaseOutcome> = {}): RebaseOutcome {
  return { status, findings: [], notes: [], conflicts: [], ...extra };
}

function refused(findings: readonly Finding[], extra: Partial<RebaseOutcome> = {}): RebaseOutcome {
  return outcome('refused', { ...extra, findings });
}

/** A rebase underway: its state, both trees, the migration file's text and the migration applied on its old base. */
interface Session {
  readonly input: RebaseInput;
  readonly layout: Layout;
  readonly state: RebaseState;
  readonly text: string;
  readonly base: BaseTree;
  readonly target: BaseTree;
  readonly original?: ExpectedOk;
  readonly notes: readonly ReplayNote[];
}

// --- the working tree ----------------------------------------------------------------------------------------------

function isTreePath(path: string, layout: Layout): boolean {
  return path === INVENTORY_FILE || treeFolderOf(path, layout) !== undefined;
}

/** The branch's committed files outside the tree and the migration, which the rebase commit keeps. */
function branchFilesOf(input: RebaseInput, at: { head: string; target: string; base: string; file: string }) {
  const layout = layoutOf(input.manifest);
  return branchFiles(input.git, { ...at, covered: (path) => path === at.file || isTreePath(path, layout) });
}

interface Working {
  /** Paths the rebase would overwrite without being able to restore them */
  readonly dirty: readonly string[];
  /** The bytes of every file the rebase may overwrite and `--abort` restores (`null`: absent) */
  readonly saved: ReadonlyMap<string, Uint8Array | null>;
}

/**
 * What a changed path of the working tree is to the rebase: a tree file or the migration (saved, then overwritten), an
 * untracked file where the target has none (left alone), or anything else (dirty: the rebase would lose it).
 */
function pathRole(
  entry: StatusEntry,
  at: { file: string; layout: Layout; targetPaths: ReadonlySet<string> },
): 'saved' | 'kept' | 'dirty' {
  if (entry.path === at.file || isTreePath(entry.path, at.layout)) return 'saved';
  return entry.index === '?' && !at.targetPaths.has(entry.path) ? 'kept' : 'dirty';
}

/** The working tree's changes against HEAD: what may be overwritten (and is saved) and what may not. */
async function workingTree(input: RebaseInput, at: { file: string; target: string; layout: Layout }): Promise<Working> {
  const targetPaths = new Set((await lsTree(input.git, at.target)).map((entry) => entry.path));
  const store = new FsStore(input.root);
  const entries = await statusPorcelain(input.git);
  const roles = entries.map((entry) => [entry.path, pathRole(entry, { ...at, targetPaths })] as const);
  const dirty = roles.flatMap(([path, role]) => (role === 'dirty' ? [path] : []));
  const savedPaths = [...roles.flatMap(([path, role]) => (role === 'saved' ? [path] : [])), at.file, APPLIED_RECORD];
  const saved = new Map<string, Uint8Array | null>();
  for (const path of savedPaths) saved.set(path, (await store.read(path)) ?? null);
  return { dirty, saved };
}

/** Sets the working tree's `paths` to `desired` (absent: removed). */
async function stagePaths(
  overlay: WritableStore,
  at: { paths: Iterable<string>; desired: (path: string) => Promise<Uint8Array | undefined>; working: FileStore },
): Promise<void> {
  for (const path of at.paths) {
    const want = await at.desired(path);
    if (want === undefined) await overlay.remove(path);
    else await overlay.write(path, want);
  }
}

/** Paths that differ between two commits (both sides of a rename). */
async function changedBetween(git: GitContext, a: string, b: string): Promise<string[]> {
  return (await diffNameStatus(git, a, b)).flatMap((item) =>
    item.from === undefined ? [item.path] : [item.path, item.from],
  );
}

function transaction(input: RebaseInput, stage: (overlay: WritableStore) => Promise<void>): Promise<TransactionResult> {
  return runTransaction({ root: input.root, command: 'rebase', mode: 'resolution', stage, write: true });
}

// --- steps ---------------------------------------------------------------------------------------------------------

/**
 * Writes the migration with its conflict blocks and the state (phase `conflicts`). The rebase transactions have no
 * gate and no stale-input check, so they are never refused; their findings are recovered transactions (RT-007).
 */
async function stopOnConflicts(
  session: Session,
  migration: Migration,
  conflicts: readonly ConflictBlock[],
): Promise<RebaseOutcome> {
  const { input, state } = session;
  const text = writeMigration({ ...migration, conflict: conflicts }, session.text);
  const written = await transaction(input, async (overlay) => {
    await overlay.write(state.migration, text);
    await overlay.write(REBASE_STATE, stateJson({ ...state, phase: 'conflicts' }));
  });
  const findings = [
    ...written.findings,
    ...conflictFindings(state.migration, conflicts),
    ...noteFindings(session.notes),
  ];
  return outcome('conflicts', { findings, notes: session.notes, conflicts, state });
}

/** Writes the rebase commit's tree into the working tree, drops the stale apply record, records phase `commit`. */
async function writeCommitted(session: Session, commit: string): Promise<TransactionResult> {
  const { input, state } = session;
  const next = await GitTreeStore.open(input.git, commit);
  try {
    const paths = new Set([...(await changedBetween(input.git, state.head, commit)), ...state.saved.keys()]);
    paths.delete(APPLIED_RECORD);
    const written = await transaction(input, async (overlay) => {
      await stagePaths(overlay, { paths, desired: (path) => next.read(path), working: new FsStore(input.root) });
      await overlay.remove(APPLIED_RECORD);
      await overlay.write(REBASE_STATE, stateJson({ ...state, phase: 'commit', commit }));
    });
    // the transaction writes bytes: an executable or symbolic link of the commit gets its mode back
    await restoreModes(input.git, commit, [...paths]);
    return written;
  } finally {
    await next.close();
  }
}

/** Moves the branch to the rebase commit and ends the rebase. */
async function land(input: RebaseInput, state: RebaseState, commit: string): Promise<void> {
  await moveBranch(input.git, { branch: state.branch, from: state.head, to: commit });
  await rm(join(input.root, REBASE_STATE), { force: true });
}

/** Applies the replayed migration on the target tip, gates it (K4/K5 become conflicts), commits and lands it. */
async function finish(session: Session, migration: Migration): Promise<RebaseOutcome> {
  const { input, state, layout } = session;
  const replayed: Migration = { ...migration, base: state.target.commit };
  const result = applyToBase({ base: session.target, migration: replayed, file: state.migration, layout });
  if (!result.ok) return refused(result.findings, { state, notes: session.notes });
  const resolved = new Set((migration.resolutions ?? []).map((item) => item.id));
  const rules = await ruleConflicts({
    result,
    ...optional('before', session.original),
    migration: replayed,
    layout,
    ...optional('check', input.check),
    resolved,
  });
  if (rules.blocks.length > 0) return stopOnConflicts(session, migration, rules.blocks);
  if (rules.gate.blocking.length > 0)
    return refused(rules.gate.blocking, { expected: result, gate: rules.gate, state });
  const text = writeMigration(replayed, session.text);
  const kept = await branchFilesOf(input, { ...state, target: state.target.commit, file: state.migration });
  const files = new Map<string, Uint8Array | null>(kept.files);
  for (const path of result.changed) files.set(path, result.files.get(path) ?? null);
  files.set(state.migration, ENCODER.encode(text));
  const commit = await rebaseCommit(input.git, {
    target: state.target.commit,
    head: state.head,
    strategy: state.strategy,
    files,
    message: `${replayed.tag}: ${replayed.title}`,
    trailers: [
      { key: 'Aspec-Tag', value: replayed.tag },
      // Not `Aspec-Target`: that trailer marks a prepare commit (AD §9.5), and a rebased branch still needs prepare
      // (check --strict and the MR reports, AD §10.1) before it merges.
      { key: REBASE_TRAILER, value: state.target.commit },
    ],
  });
  const written = await writeCommitted(session, commit);
  await land(input, state, commit);
  return outcome('rebased', {
    findings: [
      ...written.findings,
      ...noteFindings(session.notes),
      ...rules.gate.findings.filter((item) => item.level !== 'E'),
    ],
    notes: session.notes,
    state,
    commit,
    expected: result,
    gate: rules.gate,
  });
}

// --- start ---------------------------------------------------------------------------------------------------------

interface Started {
  readonly file: string;
  readonly migration: Migration;
  readonly text: string;
  readonly target: Target;
  readonly branch: string;
}

/** Why a rebase cannot start: one in progress, a detached HEAD, no target, or no open migration. */
async function preconditions(input: RebaseInput): Promise<Started | { readonly findings: readonly Finding[] }> {
  if ((await readState(input.root)) !== undefined) return { findings: [rbFinding('RB-003', 'in-progress')] };
  const branch = await headRef(input.git);
  if (branch === undefined) return { findings: [rbFinding('RB-003', 'detached')] };
  const target = await resolveTarget(input.git, input.target);
  if (target === undefined) return { findings: [rbFinding('RB-003', 'no-target')] };
  const store = new FsStore(input.root);
  const open = await openMigration({ store, git: input.git, target, ...optional('file', input.migration) });
  if (!open.ok) return open;
  return { file: open.file, migration: open.migration, text: open.text, target, branch };
}

/**
 * Refusals of the working tree and the branch: uncaptured edits (RV-016), changes outside the tree (RB-004 `dirty`),
 * and committed files outside the tree both the branch and the target changed (RB-004 `committed`).
 */
async function workingRefusals(
  input: RebaseInput,
  at: { started: Started; original: ExpectedOk; working: Working; base: string },
): Promise<Finding[]> {
  const { git, root, manifest } = input;
  const { file, target } = at.started;
  const edits = await uncapturedFiles({ git, root, manifest, file, expected: at.original });
  const dirty = at.working.dirty.length === 0 ? [] : [rbFinding('RB-004', 'dirty', { actual: [...at.working.dirty] })];
  const head = await resolveRef(git, 'HEAD');
  const both = (await branchFilesOf(input, { head, target: target.commit, base: at.base, file })).conflicts;
  const committed = both.length === 0 ? [] : [rbFinding('RB-004', 'committed', { actual: [...both] })];
  return [...edits.map((path) => unrecordedFinding({ file: path, template: 'changed' })), ...dirty, ...committed];
}

/** `aspec rebase`: starts a rebase onto the target. */
export async function startRebase(input: RebaseInput): Promise<RebaseOutcome> {
  const started = await preconditions(input);
  if ('findings' in started) return refused(started.findings);
  const { file, migration, target } = started;
  if (migration.base === target.commit) return outcome('up-to-date', { findings: [rbFinding('RB-002', 'up-to-date')] });
  const layout = layoutOf(input.manifest);
  const base = await readBase(input.git, migration.base, layout);
  const original = applyToBase({ base, migration, file, layout });
  if (!original.ok) return refused(original.findings);
  /* v8 ignore next -- readBase refused a migration without a base */
  const oldBase = migration.base ?? '';
  const working = await workingTree(input, { file, target: target.commit, layout });
  const refusals = await workingRefusals(input, { started, original, working, base: oldBase });
  if (refusals.length > 0) return refused(refusals);
  const targetTree = await readBase(input.git, target.commit, layout);
  const events = targetEvents(
    await targetMigrations(input.git, { base: base.inventory, target: target.commit }),
    layout,
  );
  const replayed = replayMigration({ migration, base, target: targetTree, events, layout });
  const state: RebaseState = {
    phase: 'conflicts',
    migration: file,
    target: { ref: target.ref, commit: target.commit },
    base: oldBase,
    head: await resolveRef(input.git, 'HEAD'),
    branch: started.branch,
    strategy: input.strategy ?? 'rebase',
    saved: working.saved,
  };
  const session = {
    input,
    layout,
    state,
    text: started.text,
    base,
    target: targetTree,
    original,
    notes: replayed.notes,
  };
  if (replayed.conflicts.length > 0) return stopOnConflicts(session, replayed.migration, replayed.conflicts);
  return finish(session, replayed.migration);
}

// --- continue and abort --------------------------------------------------------------------------------------------

async function inProgress(input: RebaseInput): Promise<RebaseState | Finding> {
  return (await readState(input.root)) ?? rbFinding('RB-003', 'not-in-progress');
}

/** The migration as it was before the rebase, applied on its old base (`undefined` when it does not apply). */
function originalOf(state: RebaseState, base: BaseTree, layout: Layout): ExpectedOk | undefined {
  const bytes = state.saved.get(state.migration) ?? null;
  const migration = bytes === null ? undefined : parseMigration(bytes).migration;
  if (migration === undefined) return undefined;
  const applied = applyToBase({ base, migration, file: state.migration, layout });
  return applied.ok ? applied : undefined;
}

/** `aspec rebase --continue`: refuses while a conflict block remains (RV-020), then re-applies and commits. */
export async function continueRebase(input: RebaseInput): Promise<RebaseOutcome> {
  const state = await inProgress(input);
  if (!('phase' in state)) return refused([state]);
  if (state.commit !== undefined) {
    await land(input, state, state.commit);
    return outcome('rebased', { state, commit: state.commit });
  }
  const open = await readMigration(new FsStore(input.root), state.migration);
  if (!open.ok) return refused(open.findings, { state });
  const blocks = open.migration.conflict ?? [];
  if (blocks.length > 0)
    return outcome('conflicts', { findings: openConflictFindings(state.migration, blocks), conflicts: blocks, state });
  const layout = layoutOf(input.manifest);
  const base = await readBase(input.git, state.base, layout);
  const target = await readBase(input.git, state.target.commit, layout);
  const original = originalOf(state, base, layout);
  const session = { input, layout, state, text: open.text, base, target, ...optional('original', original), notes: [] };
  return finish(session, open.migration);
}

/**
 * A crash between the branch move and the removal of the state leaves the branch on the rebase commit: move it back
 * (compare-and-swap) and make the index the old head's tree again before the files are restored.
 */
async function unland(input: RebaseInput, state: RebaseState): Promise<void> {
  if (state.commit === undefined || (await revParse(input.git, state.branch)) !== state.commit) return;
  await moveBranch(input.git, { branch: state.branch, from: state.commit, to: state.head });
}

/** `aspec rebase --abort`: moves the branch back if it moved, restores every file the rebase changed and ends it. */
export async function abortRebase(input: RebaseInput): Promise<RebaseOutcome> {
  const state = await inProgress(input);
  if (!('phase' in state)) return refused([state]);
  await unland(input, state);
  const head = await GitTreeStore.open(input.git, state.head);
  try {
    const moved = state.commit === undefined ? [] : await changedBetween(input.git, state.head, state.commit);
    const paths = new Set([...moved, ...state.saved.keys()]);
    const desired = async (path: string): Promise<Uint8Array | undefined> => {
      const saved = state.saved.get(path);
      return saved === undefined ? head.read(path) : (saved ?? undefined);
    };
    const written = await transaction(input, async (overlay) => {
      await stagePaths(overlay, { paths, desired, working: new FsStore(input.root) });
      await overlay.remove(REBASE_STATE);
    });
    return outcome('aborted', { findings: written.findings, state });
  } finally {
    await head.close();
  }
}
