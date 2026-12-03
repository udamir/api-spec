/**
 * `aspec migration status` (MCD §10): where the branch stands, in one report: the migration (file, tag, title, base,
 * groups and changes), the tree against it (up to date, stale, uncaptured edits with their files, or not applicable),
 * the base against the target (RV-009 when the target changed files the migration or its cascade touches), open
 * conflict blocks, and the next command to run: `aspec resolve` while conflict blocks are open, `aspec rebase --target
 * <ref>` on RV-009, `aspec prepare --target <ref>` when everything is clean and the branch is not prepared, `merge` once
 * it is prepared (AD §9.5, §9.7, §10.1).
 *
 * While a rebase is in progress (`.aspec/rebase.json`) only the rebase state is reported: the migration then holds the
 * replayed changes (written against the target, still on the old base), so neither the tree against the old base nor
 * RV-009 means anything. The findings are the open blocks (RV-020, exit 7) and `next` is `aspec conflicts` while any is
 * open, else `aspec rebase --continue`.
 */
import type { Manifest } from '../layout/index.ts';
import { createFinding, type Finding } from '../report/index.ts';
import { CHANGE_LISTS } from '../revision/index.ts';
import { FsStore, type FileStore } from '../store/index.ts';
import { optional, type JsonObject } from '../util/index.ts';
import type { GitContext } from '../vcs/index.ts';
import { readRecord, uncapturedFiles } from './apply.ts';
import { computeExpected, conflictFindings, layoutOf, sameBytes, type ExpectedOk } from './expected.ts';
import { openMigration, resolveTarget, type OpenMigration, type Target } from './open.ts';
import { isPrepared } from './prepared.ts';
import { MIGRATE_REGISTRY } from './rules.ts';
import { targetMoved } from './stages.ts';
import { isExpectedPath } from './state.ts';

/** The state file of a rebase in progress (written and owned by `aspec rebase`; status only asks whether it exists) */
export const REBASE_STATE_FILE = '.aspec/rebase.json';

export type TreeState = 'no-migration' | 'invalid' | 'failing' | 'up-to-date' | 'stale' | 'uncaptured' | 'rebasing';

/** Whether `aspec rebase` is in progress in the working tree (its state file exists). */
export async function rebaseInProgress(store: FileStore): Promise<boolean> {
  return (await store.read(REBASE_STATE_FILE)) !== undefined;
}

export interface StatusOutcome {
  readonly findings: readonly Finding[];
  readonly data: JsonObject;
  readonly lines: readonly string[];
}

export interface StatusInput {
  readonly root: string;
  readonly git: GitContext;
  readonly manifest: Manifest;
  readonly file?: string;
  readonly target?: string;
}

async function upToDate(root: string, expected: ExpectedOk, manifest: Manifest): Promise<boolean> {
  const store = new FsStore(root);
  const layout = layoutOf(manifest);
  for (const [path, bytes] of expected.files) {
    const working = await store.read(path);
    if (working === undefined || !sameBytes(working, bytes)) return false;
  }
  return (await store.list()).every((path) => !isExpectedPath(path, layout) || expected.files.has(path));
}

function counts(open: OpenMigration): { groups: number; changes: number } {
  const changes = open.migration.changes.reduce(
    (sum, group) =>
      sum +
      CHANGE_LISTS.reduce((inner, list) => inner + (group[list]?.length ?? 0), 0) +
      (group.new === true || group.delete === true ? 1 : 0),
    0,
  );
  return { groups: open.migration.changes.length, changes };
}

interface TreeView {
  readonly state: TreeState;
  readonly uncaptured: readonly string[];
  readonly moved: readonly string[];
  readonly expected?: ExpectedOk;
  readonly findings: readonly Finding[];
}

async function treeView(input: StatusInput, open: OpenMigration, target: Target | undefined): Promise<TreeView> {
  const expected = await computeExpected({
    git: input.git,
    migration: open.migration,
    file: open.file,
    manifest: input.manifest,
  });
  if (!expected.ok) return { state: 'failing', uncaptured: [], moved: [], findings: expected.findings };
  const uncaptured = await uncapturedFiles({
    git: input.git,
    root: input.root,
    manifest: input.manifest,
    file: open.file,
    expected,
  });
  const moved = target === undefined ? [] : await targetMoved({ git: input.git, expected, target });
  const current = await upToDate(input.root, expected, input.manifest);
  const state: TreeState = uncaptured.length > 0 ? 'uncaptured' : current ? 'up-to-date' : 'stale';
  const findings = [
    ...uncaptured.map((file) =>
      createFinding(MIGRATE_REGISTRY.require('RV-016'), {
        template: 'changed',
        file,
        pointer: '',
        command: 'aspec migration capture',
      }),
    ),
    ...moved.map((file) =>
      createFinding(MIGRATE_REGISTRY.require('RV-009'), {
        template: 'target-changed',
        file,
        pointer: '',
        /* v8 ignore next -- files moved on the target only with a target */
        command: `aspec rebase --target ${target?.ref ?? ''}`,
      }),
    ),
  ];
  return { state, uncaptured, moved, expected, findings };
}

function stateCommand(view: TreeView, open: OpenMigration): string | undefined {
  const commands: Partial<Record<TreeState, string>> = {
    uncaptured: 'aspec migration capture',
    failing: `edit ${open.file}, then aspec migration apply`,
    stale: 'aspec migration apply',
  };
  return commands[view.state];
}

interface NextInput {
  readonly ref: string;
  readonly prepared: boolean;
}

function nextCommand(view: TreeView, open: OpenMigration, target: NextInput): string {
  if ((open.migration.conflict ?? []).length > 0) return 'aspec resolve';
  if (view.moved.length > 0) return `aspec rebase --target ${target.ref}`;
  const state = stateCommand(view, open);
  if (state !== undefined) return state;
  return target.prepared ? 'merge' : `aspec prepare --target ${target.ref}`;
}

/** Whether the branch is prepared for the target (only asked when the tree is up to date with the migration). */
async function preparedFor(input: StatusInput, open: OpenMigration, view: TreeView, target?: Target): Promise<boolean> {
  if (target === undefined || view.expected === undefined || view.state !== 'up-to-date') return false;
  return isPrepared({
    git: input.git,
    expected: view.expected,
    migration: open,
    target,
    layout: layoutOf(input.manifest),
  });
}

/** The view while a rebase is in progress: nothing of the tree is computed. */
const REBASING: TreeView = { state: 'rebasing', uncaptured: [], moved: [], findings: [] };

function textLines(open: OpenMigration, view: TreeView, data: { next: string; target?: Target }): string[] {
  const conflicts = (open.migration.conflict ?? []).length;
  if (view.state === 'rebasing')
    return [
      `migration: ${open.file} (${open.migration.tag}: ${open.migration.title})`,
      `rebase: in progress, ${conflicts} open conflict${conflicts === 1 ? '' : 's'}`,
      `next: ${data.next}`,
    ];
  /* v8 ignore next -- the expected tree was computed, so the migration has a base */
  const base = open.migration.base ?? '';
  const lines = [
    `migration: ${open.file} (${open.migration.tag}: ${open.migration.title})`,
    `tree: ${view.state}${view.uncaptured.length > 0 ? ` in ${view.uncaptured.join(', ')}` : ''}`,
    `base: ${base.slice(0, 7)}${data.target === undefined ? '' : `, target tip: ${data.target.commit.slice(0, 7)}`}${view.moved.length > 0 ? '; target changed files the migration touches' : ''}`,
  ];
  return [...lines, `next: ${data.next}`];
}

/** The report when there is no open migration (or it does not parse). */
function noMigration(findings: readonly Finding[]): StatusOutcome {
  const none = findings.every((item) => item.rule === 'MN-002');
  const next = none ? 'aspec migration new <tag> "<title>"' : 'fix the migration file';
  const data = { state: none ? 'no-migration' : 'invalid', next, uncaptured: [] };
  return { findings: none ? [] : findings, data, lines: [`next: ${next}`] };
}

async function statusData(
  input: StatusInput,
  open: OpenMigration,
  view: { tree: TreeView; next: string; target: Target | undefined; prepared: boolean; rebasing: boolean },
): Promise<JsonObject> {
  const { tree, next, target, prepared, rebasing } = view;
  const record = await readRecord(input.root);
  const base = open.migration.base;
  const migration = {
    file: open.file,
    tag: open.migration.tag,
    title: open.migration.title,
    ...optional('base', base),
    ...counts(open),
  };
  return {
    state: tree.state,
    migration,
    uncaptured: [...tree.uncaptured],
    applied: record === undefined ? null : { migration: record.migration, base: record.base, digest: record.digest },
    base: {
      /* v8 ignore next -- the expected tree was computed, so the migration has a base */
      commit: base ?? null,
      target: target === undefined ? null : { ref: target.ref, commit: target.commit },
      upToDate: target === undefined || target.commit === base,
      touched: [...tree.moved],
    },
    conflicts: (open.migration.conflict ?? []).length,
    prepared,
    rebasing,
    next,
  };
}

/** The status while `aspec rebase` is in progress: the open blocks and the command that moves the rebase on. */
async function rebaseStatus(
  input: StatusInput,
  open: OpenMigration,
  target: Target | undefined,
): Promise<StatusOutcome> {
  const findings = conflictFindings(open.migration, open.file);
  const next = findings.length > 0 ? 'aspec conflicts' : 'aspec rebase --continue';
  const view = { tree: REBASING, next, target, prepared: false, rebasing: true };
  const data = await statusData(input, open, view);
  return { findings, data, lines: textLines(open, REBASING, { next, ...optional('target', target) }) };
}

/** The status of the branch. */
export async function runStatus(input: StatusInput): Promise<StatusOutcome> {
  const target = await resolveTarget(input.git, input.target);
  const store = new FsStore(input.root);
  const open = await openMigration({
    store,
    git: input.git,
    ...optional('target', target),
    ...optional('file', input.file),
  });
  if (!open.ok) return noMigration(open.findings);
  if (await rebaseInProgress(store)) return rebaseStatus(input, open, target);
  const tree = await treeView(input, open, target);
  const prepared = await preparedFor(input, open, tree, target);
  const next = nextCommand(tree, open, { ref: target?.ref ?? '<ref>', prepared });
  const data = await statusData(input, open, { tree, next, target, prepared, rebasing: false });
  return { findings: tree.findings, data, lines: textLines(open, tree, { next, ...optional('target', target) }) };
}
