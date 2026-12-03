/**
 * The writing subcommands besides apply: `migration new` (MCD §5), `migration capture` (MCD §7; refused with MN-012
 * while the migration changed since it was last applied) and `migration tidy` (MCD §9). Each writes through a transaction; capture writes the migration first and then applies it (so a gate
 * refusal of the apply never loses the captured edits), discarding only the captured paths.
 */
import { MANIFEST_FILE, type Manifest } from '../layout/index.ts';
import { createFinding, type Finding, type PlannedOperation } from '../report/index.ts';
import { FsStore } from '../store/index.ts';
import { runTransaction, type TransactionResult } from '../txn/index.ts';
import { optional } from '../util/index.ts';
import { readFileAt, resolveRef, type GitContext } from '../vcs/index.ts';
import { lostComments, type YamlComment } from '../yaml/index.ts';
import {
  APPLIED_RECORD,
  capturedRecordText,
  migrationDigest,
  readRecord,
  runApply,
  type AppliedRecord,
  type ApplyOutcome,
} from './apply.ts';
import { captureTree, type CaptureResult } from './capture.ts';
import { computeExpected, layoutOf, readBase, type Expected, type ExpectedOk } from './expected.ts';
import type { GateCheck } from './gate.ts';
import { migrationPath } from './inventory.ts';
import { openMigrationFiles, resolveTarget, type OpenMigration, type Target } from './open.ts';
import { MIGRATE_REGISTRY } from './rules.ts';
import { isExpectedPath } from './state.ts';
import { tagProblem } from './tag.ts';
import { tidyMigration } from './tidy.ts';
import type { ChangeGroup, Migration } from './types.ts';
import { writeMigration } from './write.ts';

function rule(id: string, template: string, extra: { file?: string; command?: string } = {}): Finding {
  return createFinding(MIGRATE_REGISTRY.require(id), {
    template,
    ...(extra.file === undefined ? {} : { file: extra.file, pointer: '' }),
    ...optional('command', extra.command),
  });
}

/** The planned operations on migration files (the applied record capture marks is bookkeeping, not a planned change). */
function planOf(result: TransactionResult, prefix: string): PlannedOperation[] {
  const files = result.plan.filter((item) => item.path !== APPLIED_RECORD);
  return files.map((item, index) => ({
    id: `${prefix}-${index + 1}`,
    path: item.path,
    action: item.action,
    ...(item.before === null ? {} : { before: item.before }),
    /* v8 ignore next -- these transactions write migration files, never delete them */
    ...(item.after === null ? {} : { after: item.after }),
    resolves: [],
  }));
}

/** Writes one migration file through a transaction. */
export async function writeMigrationFile(input: {
  readonly root: string;
  readonly command: string;
  readonly file: string;
  readonly text: string;
  readonly write: boolean;
  /** The applied record to write in the same transaction (capture marks the text it wrote) */
  readonly record?: string;
}): Promise<TransactionResult> {
  const { record } = input;
  return runTransaction({
    root: input.root,
    command: input.command,
    mode: 'planned',
    stage: async (overlay) => {
      await overlay.write(input.file, input.text);
      if (record !== undefined) await overlay.write(APPLIED_RECORD, record);
    },
    write: input.write,
  });
}

export interface NewInput {
  readonly root: string;
  readonly git: GitContext;
  readonly manifest: Manifest;
  readonly tag?: string;
  readonly title?: string;
  readonly target?: string;
  readonly write: boolean;
}

export interface NewOutcome {
  readonly findings: readonly Finding[];
  readonly file?: string;
  readonly migration?: Migration;
  readonly target?: Target;
  readonly plan: readonly PlannedOperation[];
}

/** The target (`--target`, the upstream, `origin/HEAD`) when there is one, and the base: its tip, else HEAD. */
async function targetOf(git: GitContext, target: string | undefined): Promise<{ found?: Target; base: Target }> {
  const found = await resolveTarget(git, target);
  if (found !== undefined) return { found, base: found };
  return { base: { ref: 'HEAD', commit: await resolveRef(git, 'HEAD') } };
}

function refusal(findings: readonly Finding[]): NewOutcome {
  return { findings, plan: [] };
}

/** Why the tag cannot start a migration: missing, malformed (RV-004), or already merged on the target (RV-005). */
async function tagRefusal(
  input: NewInput,
  tag: string,
  targets: { found?: Target; base: Target },
): Promise<NewOutcome | undefined> {
  const file = migrationPath(tag);
  const target = targets.base;
  const store = new FsStore(input.root);
  const open = await openMigrationFiles({ store, git: input.git, ...optional('target', targets.found) });
  if (open.length > 0) return refusal(open.map((path) => rule('RV-005', 'several-open', { file: path })));
  const merged = await readFileAt(input.git, target.commit, file);
  const existing = await store.read(file);
  return merged === undefined && existing === undefined ? undefined : refusal([rule('RV-005', 'tag-merged', { file })]);
}

/** `migration new <tag> "<title>" [--target <ref>]`. */
export async function runNew(input: NewInput): Promise<NewOutcome> {
  const { tag = '', title = '' } = input;
  if (tag === '' || title === '')
    return refusal([rule('MN-001', 'missing-tag', { command: 'aspec migration new <tag> "<title>"' })]);
  const problem = tagProblem(tag, input.manifest.change.tagPattern);
  if (problem !== undefined)
    return refusal([createFinding(MIGRATE_REGISTRY.require('RV-004'), { template: problem, actual: tag })]);
  const targets = await targetOf(input.git, input.target);
  const target = targets.base;
  if ((await readFileAt(input.git, target.commit, MANIFEST_FILE)) === undefined)
    return refusal([
      createFinding(MIGRATE_REGISTRY.require('MN-011'), { template: 'base-without-tree', actual: target.commit }),
    ]);
  const refused = await tagRefusal(input, tag, targets);
  if (refused !== undefined) return refused;
  const file = migrationPath(tag);
  const migration: Migration = { migration: tag, tag, title, base: target.commit, changes: [] };
  const text = writeMigration(migration);
  const result = await writeMigrationFile({
    root: input.root,
    command: 'migration new',
    file,
    text,
    write: input.write,
  });
  return { findings: result.findings, file, migration, target, plan: planOf(result, 'new') };
}

export interface CaptureRunInput {
  readonly root: string;
  readonly git: GitContext;
  readonly manifest: Manifest;
  readonly open: OpenMigration;
  readonly paths?: readonly string[];
  readonly renames?: readonly string[];
  readonly write: boolean;
  /** Run apply after writing the migration (default true) */
  readonly apply: boolean;
  readonly check?: GateCheck;
  /** A note for the captured group of a file (`fix <rule-id>`); noted groups are appended, not folded */
  readonly noteOf?: (file: string) => string | undefined;
  /** The working files to capture (default: read from the working tree) */
  readonly working?: ReadonlyMap<string, Uint8Array>;
}

export interface CaptureOutcome {
  readonly findings: readonly Finding[];
  readonly capture?: CaptureResult;
  readonly migration?: Migration;
  readonly text?: string;
  readonly written: boolean;
  readonly apply?: ApplyOutcome;
  readonly plan: readonly PlannedOperation[];
}

async function workingFiles(root: string, manifest: Manifest): Promise<Map<string, Uint8Array>> {
  const store = new FsStore(root);
  const layout = layoutOf(manifest);
  const files = new Map<string, Uint8Array>();
  for (const path of await store.list()) {
    if (!isExpectedPath(path, layout)) continue;
    const bytes = await store.read(path);
    /* v8 ignore next -- a listed file is readable */
    if (bytes !== undefined) files.set(path, bytes);
  }
  return files;
}

function noted(groups: readonly ChangeGroup[], noteOf: CaptureRunInput['noteOf']): ChangeGroup[] {
  return groups.map((group) => {
    const note = noteOf?.(group.file);
    return note === undefined ? group : { ...group, note };
  });
}

/** A captured migration and, when known, its expected tree on the same base. */
interface Folded {
  readonly migration: Migration;
  readonly expected?: ExpectedOk;
}

/**
 * The migration with the captured groups folded in (MCD §7.3), proven equivalent by tidy; tidy's proof applied it, so
 * its expected tree comes along for apply.
 */
function foldedMigration(input: CaptureRunInput, expected: ExpectedOk, capture: CaptureResult): Folded {
  const kept = input.open.migration.changes.filter((group) => !capture.replaced.includes(group.file));
  const appended: Migration = { ...input.open.migration, changes: [...kept, ...noted(capture.groups, input.noteOf)] };
  if (input.noteOf !== undefined) return { migration: appended };
  const tidied = tidyMigration({
    base: expected.base,
    migration: appended,
    file: input.open.file,
    layout: layoutOf(input.manifest),
  });
  /* v8 ignore next -- the migration applied (capture computed its expected tree), so tidy succeeds */
  return tidied.ok ? { migration: tidied.migration, expected: tidied.expected } : { migration: appended };
}

function captured(
  input: CaptureRunInput,
  expected: ExpectedOk,
  working: ReadonlyMap<string, Uint8Array>,
): CaptureResult {
  return captureTree({
    expected,
    working,
    layout: layoutOf(input.manifest),
    ...optional('paths', input.paths),
    ...optional('renames', input.renames),
  });
}

/** Applies the written migration, discarding only the captured paths (MCD open question 3: partial capture). */
async function applyCaptured(
  input: CaptureRunInput,
  open: OpenMigration,
  expected?: ExpectedOk,
): Promise<ApplyOutcome> {
  const discard = input.paths === undefined || input.paths.length === 0 ? true : input.paths;
  return runApply({
    root: input.root,
    git: input.git,
    manifest: input.manifest,
    open,
    discard,
    write: true,
    ...optional('check', input.check),
    ...optional('expected', expected),
  });
}

/** What capture records: the captured groups folded into the migration, its text and, when known, its expected tree. */
type Step =
  | { readonly done: CaptureOutcome }
  | { readonly capture: CaptureResult; readonly text: string; readonly folded: Folded };

/**
 * Capture up to the migration text. The expected tree of the migration before capture is not kept past it: only the
 * expected tree of the captured migration (sharing its base) goes on to apply.
 */
async function captureStep(input: CaptureRunInput): Promise<Step> {
  const { open } = input;
  const expected = await computeExpected({
    git: input.git,
    migration: open.migration,
    file: open.file,
    manifest: input.manifest,
  });
  if (!expected.ok) return { done: { findings: expected.findings, written: false, plan: [] } };
  const capture = captured(input, expected, input.working ?? (await workingFiles(input.root, input.manifest)));
  if (capture.findings.some((item) => item.level === 'E'))
    return { done: { findings: capture.findings, capture, written: false, plan: [] } };
  if (capture.groups.length === 0) return { capture, text: open.text, folded: { migration: open.migration, expected } };
  const folded = foldedMigration(input, expected, capture);
  return { capture, text: writeMigration(folded.migration, open.text), folded };
}

/**
 * Whether the migration changed since it was last applied (MCD §7.1 step 1): the applied record names it with another
 * digest than the applied or the captured one, or, without a record for it, it has changes and differs from its
 * committed text. The working tree then shows
 * the previous apply, and capturing it would record the migration's own edits undone.
 */
async function changedSinceApply(input: CaptureRunInput, record: AppliedRecord | undefined): Promise<boolean> {
  const { open } = input;
  if (record?.migration === open.file) {
    const digest = migrationDigest(open.text);
    return record.digest !== digest && record.captured !== digest;
  }
  if (open.migration.changes.length === 0) return false;
  // an open migration has a base, so the repository has a HEAD
  const committed = await readFileAt(input.git, 'HEAD', open.file);
  return committed === undefined || new TextDecoder().decode(committed) !== open.text;
}

function unappliedRefusal(input: CaptureRunInput): CaptureOutcome {
  const unapplied = rule('MN-012', 'changed', { file: input.open.file, command: 'aspec migration apply' });
  return { findings: [unapplied], written: false, plan: [] };
}

/** The record marking the text capture writes: if apply refuses it, the tree still shows its edits (no MN-012 next). */
function markedRecord(open: OpenMigration, record: AppliedRecord | undefined, text: string): string | undefined {
  return record?.migration === open.file ? capturedRecordText(record, text) : undefined;
}

/** `migration capture [<path>…] [--rename …]… [--plan] [--no-apply]`. */
export async function runCapture(input: CaptureRunInput): Promise<CaptureOutcome> {
  const record = await readRecord(input.root);
  if (input.working === undefined && (await changedSinceApply(input, record))) return unappliedRefusal(input);
  const step = await captureStep(input);
  if ('done' in step) return step.done;
  const { capture, text, folded } = step;
  const { migration } = folded;
  const written = await writeMigrationFile({
    root: input.root,
    command: 'migration capture',
    file: input.open.file,
    text,
    write: input.write,
    ...optional('record', markedRecord(input.open, record, text)),
  });
  const committed = written.status === 'committed';
  const base = {
    findings: [...capture.findings, ...written.findings],
    capture,
    migration,
    text,
    plan: planOf(written, 'capture'),
    written: committed,
  };
  if (!input.apply || !input.write) return base;
  const apply = await applyCaptured(input, { ...input.open, migration, text }, folded.expected);
  return { ...base, findings: [...base.findings, ...apply.findings], apply };
}

export interface TidyOutcome {
  readonly findings: readonly Finding[];
  readonly migration?: Migration;
  /** `false` when tidy could not evaluate the migration (it does not apply): nothing is said about it being minimal */
  readonly evaluated: boolean;
  readonly changed: boolean;
  readonly dropped: number;
  /** Comments of the items tidy dropped or folded away (MCD §9 step 4), with the pointer they had */
  readonly droppedComments: readonly YamlComment[];
  readonly plan: readonly PlannedOperation[];
}

/** Why tidy could not evaluate a migration: it does not apply (its findings), or RT-006. */
function tidyRefusal(expected: Expected): readonly Finding[] {
  /* v8 ignore else -- RT-006 (exit 4) only when the unfolded migration is not equivalent to itself */
  if (!expected.ok) return expected.findings;
  else return [createFinding(MIGRATE_REGISTRY.require('RT-006'), { template: 'refused', vars: { mode: 'tidy' } })];
}

/** `migration tidy [--plan]`. */
export async function runTidy(input: {
  root: string;
  git: GitContext;
  manifest: Manifest;
  open: OpenMigration;
  write: boolean;
}): Promise<TidyOutcome> {
  const layout = layoutOf(input.manifest);
  const base = await readBase(input.git, input.open.migration.base, layout);
  const result = tidyMigration({ base, migration: input.open.migration, file: input.open.file, layout });
  if (!result.ok) {
    const findings = tidyRefusal(result.expected);
    return { findings, evaluated: false, changed: false, dropped: 0, droppedComments: [], plan: [] };
  }
  const dropped = result.dropped.map((ref) =>
    createFinding(MIGRATE_REGISTRY.require('RV-018'), {
      template: 'no-effect',
      file: input.open.file,
      pointer: `/changes/${ref.group}/${ref.list}/${ref.index}`,
      change: ref,
    }),
  );
  if (!result.changed) {
    const unchanged = { migration: result.migration, dropped: result.dropped.length, droppedComments: [] };
    return { findings: dropped, evaluated: true, changed: false, ...unchanged, plan: [] };
  }
  const text = writeMigration(result.migration, input.open.text);
  const written = await writeMigrationFile({
    root: input.root,
    command: 'migration tidy',
    file: input.open.file,
    text,
    write: input.write,
  });
  return {
    findings: [...dropped, ...written.findings],
    migration: result.migration,
    evaluated: true,
    changed: true,
    dropped: result.dropped.length,
    droppedComments: lostComments(input.open.text, text),
    plan: planOf(written, 'tidy'),
  };
}
