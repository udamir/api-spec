/**
 * The check stages of the apply engine (AD §11.2 steps 2 and 7; the slots `recorded-changes`, `migration-rules` and
 * `history` the lint pipeline leaves open):
 * - `recorded-changes` (RV-016): on a ticket branch the checked store (working tree, index or a commit) against the
 *   expected tree of the open migration; on the target branch (no open migration) against the first parent with the
 *   migrations the commit added;
 * - `migration-rules`: RV-002 (version mismatch), RV-003 (history replay), RV-005 (merged migration modified), RV-006,
 *   RV-009 (with a target), RV-011 (examples invalid in files the migration wrote; `field-without-example`, W: a field
 *   the migration added that examples of its object exist for but none shows), RV-012 (engine failures; `wrong-layer`:
 *   a change that constrains a value a type file owns), RV-013 (derived values), RV-018, RV-019, RV-020;
 * - `history` (`--verify-history`, RV-017): the inventory replayed from the init commit.
 */
import { INVENTORY_FILE, MANIFEST_FILE, MIGRATIONS_FOLDER, type Layout, type TreeFile } from '../layout/index.ts';
import {
  fieldsWithoutExample,
  wrongLayer,
  type FieldAt,
  type Stage,
  type StageContext,
  type StageOutcome,
} from '../lint/index.ts';
import { createFinding, type ChangeRef, type Finding } from '../report/index.ts';
import { GitTreeStore, READ_CONCURRENCY, gitBlobId, mapLimit, type FileStore } from '../store/index.ts';
import {
  childPointer,
  deepEqualOrdered,
  isString,
  optional,
  parsePointer,
  sortCodePoint,
  type Json,
} from '../util/index.ts';
import { getNode } from '../paths/index.ts';
import { diffNameStatus, isWorkTree, revParse, runGit, text, type GitContext } from '../vcs/index.ts';
import {
  applyToBase,
  baseProblem,
  cachedExpected,
  committedLayout,
  layoutOf,
  readBase,
  type BaseTree,
  type Expected,
  type ExpectedOk,
} from './expected.ts';
import { migrationGate } from './gate.ts';
import { mergedModified } from './merged.ts';
import { openMigration, resolveTarget, type OpenMigration } from './open.ts';
import { replayLists, sameContent } from './replay.ts';
import { MIGRATE_REGISTRY } from './rules.ts';
import { contentContext, isExpectedPath, type StateFile } from './state.ts';
import { locatedChanges, replay, treeDifferences } from './verify.ts';
import { parseMigration } from './format.ts';
import type { Migration } from './types.ts';
import { migrationPath, parseInventory } from './inventory.ts';

export interface MigrationStageOptions {
  /** The repository; without it the stages report `unsupported` */
  readonly git?: GitContext;
  /** `--verify-history` */
  readonly verifyHistory?: boolean;
  /** `--target`: RV-009 and the open-migration lookup */
  readonly target?: string;
  /** `false` with `--no-cache`: the expected tree is computed, never read from or written to `.aspec/expected` */
  readonly cache?: boolean;
}

const RECORDED_RULES = ['RV-005', 'RV-016'];
const MIGRATION_RULES = [
  'RV-002',
  'RV-003',
  'RV-005',
  'RV-006',
  'RV-009',
  'RV-011',
  'RV-012',
  'RV-013',
  'RV-018',
  'RV-019',
  'RV-020',
];

interface Branch {
  readonly kind: 'branch';
  readonly git: GitContext;
  readonly open: OpenMigration;
  /** The expected tree, computed once on first use */
  readonly expected: () => Promise<Expected>;
}

interface TargetBranch {
  readonly kind: 'target';
  /** The expected files of the parent plus the migrations added, or the failure */
  readonly expected?: Expected | { readonly ok: true; readonly files: ReadonlyMap<string, Uint8Array> };
  /** Only these paths can differ from `expected`, which then holds their expected bytes alone */
  readonly paths?: readonly string[];
}

/**
 * Recorded-change verification cannot run, and the findings say why: several open migrations (RV-005), an open
 * migration that does not parse, a base that is not available (MN-009) or holds no tree (MN-011). Both mandatory
 * stages then fail (exit 6 at least), so the check never passes an edit it did not verify.
 */
interface Stopped {
  readonly kind: 'stopped';
  readonly reason: string;
  readonly findings: readonly Finding[];
}

type Situation = Branch | TargetBranch | Stopped | { readonly kind: 'none'; readonly reason: string };

function unsupported(reason: string): StageOutcome {
  return { findings: [], state: 'unsupported', reason };
}

/** A stopped situation's outcome: the first stage reports the findings, both fail. */
function stopped(situation: Stopped, own: boolean): StageOutcome {
  return { findings: own ? situation.findings : [], state: 'failed', reason: situation.reason };
}

async function addedMigrations(
  store: FileStore,
  parentTags: readonly string[],
): Promise<{ file: string; migration: Migration }[]> {
  const bytes = await store.read(INVENTORY_FILE);
  const tags = bytes === undefined ? [] : parseInventory(bytes).tags;
  const known = new Set(parentTags);
  const out: { file: string; migration: Migration }[] = [];
  for (const tag of tags.filter((item) => !known.has(item))) {
    const file = migrationPath(tag);
    const source = await store.read(file);
    const migration = source === undefined ? undefined : parseMigration(source, { file }).migration;
    if (migration !== undefined) out.push({ file, migration });
  }
  return out;
}

/** Whether a commit holds a tree (its `aspec.yaml`): the parent of the init commit does not. */
async function hasTree(git: GitContext, commit: string): Promise<boolean> {
  const store = await GitTreeStore.open(git, commit);
  try {
    return store.blobId(MANIFEST_FILE) !== undefined;
  } finally {
    await store.close();
  }
}

async function isShallow(git: GitContext): Promise<boolean> {
  return text(await runGit(git, ['rev-parse', '--is-shallow-repository'])).trim() === 'true';
}

/** The migrations the checked store adds to a commit's inventory. */
async function addedTo(ctx: StageContext, commit: GitTreeStore): Promise<{ file: string; migration: Migration }[]> {
  const inventory = await commit.read(INVENTORY_FILE);
  return addedMigrations(ctx.store, inventory === undefined ? [] : parseInventory(inventory).tags);
}

/** A checked file's git blob id: the loaded tree's bytes hashed, else the store's; `undefined` when it is missing. */
async function checkedBlobId(ctx: StageContext, path: string): Promise<string | undefined> {
  const bytes = ctx.tree.files.get(path)?.bytes ?? (await ctx.store.read(path));
  return bytes === undefined ? undefined : gitBlobId(bytes);
}

/**
 * The checked store against a commit it adds no migration to, whose tree is then the expected tree as it is
 * (check-speed): the paths a full comparison visits (the commit's expected paths in its own layout, the store's in the
 * checked one) are compared by git blob id, and only those that differ are read and verified. An unchanged tree reads
 * and parses no committed file; every edit, deletion and new file still differs.
 */
async function unchangedSince(
  ctx: StageContext,
  input: { commit: GitTreeStore; layout: Layout },
): Promise<TargetBranch> {
  const committed = await committedLayout(input.commit, input.layout);
  const ids = new Map(
    (await input.commit.list())
      .filter((path) => isExpectedPath(path, committed))
      .map((path) => [path, input.commit.blobId(path)]),
  );
  const listed = (await ctx.store.list()).filter((path) => isExpectedPath(path, input.layout));
  const paths = sortCodePoint(new Set([...ids.keys(), ...listed]));
  const checked = await mapLimit(paths, READ_CONCURRENCY, (path) => checkedBlobId(ctx, path));
  const differing = paths.filter((path, index) => checked[index] === undefined || checked[index] !== ids.get(path));
  const committedFiles = differing.filter((path) => ids.has(path));
  const bytes = await mapLimit(committedFiles, READ_CONCURRENCY, (path) => input.commit.read(path));
  const files = new Map(committedFiles.flatMap((path, index) => entryOf(path, bytes[index])));
  return { kind: 'target', expected: { ok: true, files }, paths: differing };
}

function entryOf(path: string, bytes: Uint8Array | undefined): [string, Uint8Array][] {
  /* v8 ignore next -- a path the commit lists always reads */
  return bytes === undefined ? [] : [[path, bytes]];
}

/**
 * A commit with a tree plus the migrations the checked store adds to its inventory. Without added migrations the
 * commit's tree is the expected tree, and only the files that differ from it are verified.
 */
async function replayOn(
  ctx: StageContext,
  input: { git: GitContext; commit: string; layout: Layout },
): Promise<TargetBranch> {
  const commit = await GitTreeStore.open(input.git, input.commit);
  try {
    const migrations = await addedTo(ctx, commit);
    if (migrations.length === 0) return await unchangedSince(ctx, { commit, layout: input.layout });
    const base = await readBase(input.git, commit.commit, input.layout);
    return { kind: 'target', expected: await replay({ base, migrations, layout: input.layout }) };
  } finally {
    await commit.close();
  }
}

const STOP_REASONS: Readonly<Record<string, string>> = {
  shallow: 'the parent commit is not available in a shallow clone (git fetch --unshallow)',
  'base-missing': 'the base commit of the migration is not available (git fetch)',
  'base-without-tree': 'the base commit of the migration holds no tree',
};

function stoppedBy(seed: { rule: string; template: string; command?: string; actual?: Json }): Stopped {
  const finding = createFinding(MIGRATE_REGISTRY.require(seed.rule), {
    template: seed.template,
    ...optional('command', seed.command),
    ...optional('actual', seed.actual),
  });
  /* v8 ignore next -- every template of MN-009 and MN-011 has a reason */
  return { kind: 'stopped', reason: STOP_REASONS[seed.template] ?? seed.template, findings: [finding] };
}

/**
 * Target-branch mode: the parent commit's tree plus the migrations this commit adds (AD §11.2 step 2). In a shallow
 * clone without the parent the check stops (MN-009). The init commit (no parent, or a parent without a tree) imported
 * the tree: the working tree is verified against the init commit itself (its uncommitted edits). The index is verified
 * against `HEAD`, the parent of the commit it stages.
 */
async function targetSituation(ctx: StageContext, git: GitContext, layout: Layout): Promise<Situation> {
  if (ctx.store.kind !== 'git-index') return workingTargetSituation(ctx, git, layout);
  const head = await treeCommit(git, 'HEAD');
  return head === undefined ? { kind: 'target' } : replayOn(ctx, { git, commit: head, layout });
}

/** A revision's commit when it exists and holds a tree. */
async function treeCommit(git: GitContext, revision: string): Promise<string | undefined> {
  const commit = await revParse(git, revision);
  return commit !== undefined && (await hasTree(git, commit)) ? commit : undefined;
}

async function workingTargetSituation(ctx: StageContext, git: GitContext, layout: Layout): Promise<Situation> {
  const parent = await revParse(git, 'HEAD^1');
  if (parent !== undefined && (await hasTree(git, parent))) return replayOn(ctx, { git, commit: parent, layout });
  if (parent === undefined && (await isShallow(git)))
    return stoppedBy({ rule: 'MN-009', template: 'shallow', command: 'git fetch --unshallow' });
  const head = await treeCommit(git, 'HEAD');
  return head === undefined ? { kind: 'target' } : replayOn(ctx, { git, commit: head, layout });
}

/** The base of the open migration, or the stop when it is not available (MN-009) or holds no tree (MN-011). */
async function baseOrStop(git: GitContext, open: OpenMigration, layout: Layout): Promise<BaseTree | Stopped> {
  const problem = await baseProblem(git, open.migration.base);
  if (problem !== undefined) return stoppedBy({ ...problem.seed, actual: open.migration.base ?? null });
  return readBase(git, open.migration.base, layout);
}

function notOpen(findings: readonly Finding[]): Stopped {
  const several = findings.some((item) => item.rule === 'RV-005');
  const reason = several ? 'more than one migration is open (RV-005)' : 'the open migration does not parse';
  return { kind: 'stopped', reason, findings };
}

async function situationOf(ctx: StageContext, options: MigrationStageOptions): Promise<Situation> {
  const git = options.git;
  if (git === undefined || !(await isWorkTree(git)))
    return { kind: 'none', reason: 'migration verification needs a git repository' };
  const target = options.target === undefined ? undefined : await resolveTarget(git, options.target);
  const open = await openMigration({ store: ctx.store, git, ...(target === undefined ? {} : { target }) });
  const layout = layoutOf(ctx.manifest);
  if (!open.ok) {
    const none = open.findings.every((item) => item.rule === 'MN-002' && item.message.template === 'no-migration');
    return none ? targetSituation(ctx, git, layout) : notOpen(open.findings);
  }
  const base = await baseOrStop(git, open, layout);
  if ('kind' in base) return base;
  let computed: Expected | undefined;
  const expected = async (): Promise<Expected> => {
    computed ??= applyToBase({ base, migration: open.migration, file: open.file, layout });
    return computed;
  };
  return { kind: 'branch', git, open, expected };
}

function memo(options: MigrationStageOptions): (ctx: StageContext) => Promise<Situation> {
  const cache = new WeakMap<StageContext['tree'], Promise<Situation>>();
  return (ctx) => {
    const known = cache.get(ctx.tree);
    if (known !== undefined) return known;
    const created = situationOf(ctx, options);
    cache.set(ctx.tree, created);
    return created;
  };
}

const NOT_APPLYING = 'the migration does not apply; see migration-rules';

/** Target-branch mode: the parent with the added migrations against the checked store. */
async function targetChanges(ctx: StageContext, situation: TargetBranch): Promise<StageOutcome> {
  const expected = situation.expected;
  if (expected === undefined) return { findings: [] };
  // a merged migration that does not replay on the parent: there is nothing to verify the commit against
  if (!expected.ok)
    return { findings: expected.findings, state: 'failed', reason: 'the added migrations do not apply' };
  const layout = layoutOf(ctx.manifest);
  const paths = optional('paths', situation.paths);
  return { findings: await treeDifferences({ files: expected.files, store: ctx.store, layout, ...paths }) };
}

/** Ticket-branch mode: the expected tree (from the cache when present); differences name the change that wrote them. */
async function branchChanges(ctx: StageContext, situation: Branch, cache?: boolean): Promise<StageOutcome> {
  const { open, git } = situation;
  const input = { git, root: git.cwd, migration: open.migration, file: open.file, manifest: ctx.manifest };
  const cached = await cachedExpected({ ...input, compute: situation.expected, ...optional('cache', cache) });
  if (!cached.ok) return unsupported(NOT_APPLYING);
  const findings = await treeDifferences({ files: cached.files, store: ctx.store, layout: layoutOf(ctx.manifest) });
  if (findings.length === 0) return { findings };
  const full = await situation.expected();
  /* v8 ignore next -- the cached files came from this same migration and base, which applied */
  return { findings: full.ok ? locatedChanges(findings, full) : findings };
}

async function recordedChanges(
  ctx: StageContext,
  situation: Situation,
  options: MigrationStageOptions,
): Promise<StageOutcome> {
  if (situation.kind === 'none') return unsupported(situation.reason);
  if (situation.kind === 'stopped') return stopped(situation, true);
  return situation.kind === 'target' ? targetChanges(ctx, situation) : branchChanges(ctx, situation, options.cache);
}

function rv(rule: string, input: { template: string; file: string; pointer?: string }): Finding {
  return createFinding(MIGRATE_REGISTRY.require(rule), {
    template: input.template,
    file: input.file,
    pointer: input.pointer ?? '',
  });
}

/** RV-018: changes without effect at the base; a remove and an add of the same value in one group. */
function ineffective(open: OpenMigration, expected: ExpectedOk): Finding[] {
  const noEffect = expected.applied.noEffect.map((ref) =>
    createFinding(MIGRATE_REGISTRY.require('RV-018'), {
      template: 'no-effect',
      file: open.file,
      pointer: `/changes/${ref.group}/${ref.list}/${ref.index}`,
      change: ref,
    }),
  );
  const pairs = open.migration.changes.flatMap((group, index) =>
    (group.remove ?? []).flatMap((removed, at) => {
      const base = expected.base.state.get(group.file);
      if (base === undefined) return [];
      const value = locate(base, removed.path);
      const added = (group.add ?? []).some((item) => value !== undefined && deepEqualOrdered(item.value, value));
      return added
        ? [rv('RV-018', { template: 'remove-add', file: open.file, pointer: `/changes/${index}/remove/${at}` })]
        : [];
    }),
  );
  return [...noEffect, ...pairs];
}

function locate(file: StateFile, path: string): Json | undefined {
  const found = getNode({ root: file.content, context: contentContext(file), path });
  return found.ok ? found.value : undefined;
}

/** RV-003 for a model file whose latest entry is this migration's and does not replay on the base content. */
/** The latest entry of a model file and its base, when the entry is this migration's change of an existing file. */
function ownEntry(expected: ExpectedOk, file: { path: string; checked: TreeFile; tag: string }) {
  const record = file.checked.model?.history.at(-1);
  const origin = expected.applied.origin.get(file.path);
  const base = origin === undefined ? undefined : expected.base.state.get(origin);
  const own = record?.entry.tag === file.tag && record.entry.new !== true;
  return own && base?.model !== undefined ? { record, base, model: base.model } : undefined;
}

function replayFinding(expected: ExpectedOk, file: { path: string; checked: TreeFile; tag: string }): Finding[] {
  const { path, checked } = file;
  const own = ownEntry(expected, file);
  if (own === undefined) return [];
  const context = contentContext({ kind: checked.kind, content: checked.content, model: own.model });
  const replayed = replayLists(own.base.content, context, own.record.entry);
  if (replayed !== undefined && sameContent(replayed, checked.content, { kind: checked.kind, model: true })) return [];
  return [rv('RV-003', { template: 'replay', file: path, pointer: childPointer('/migrations', own.record.version) })];
}

/** RV-002 (version mismatch) and RV-003 (the latest entry does not replay) for model files the migration moved. */
function versionRules(ctx: StageContext, expected: ExpectedOk, tag: string): Finding[] {
  return [...expected.derived.state].flatMap(([path, final]) => {
    const checked = ctx.tree.files.get(path);
    if (final.model === undefined || checked?.model === undefined) return [];
    if (checked.model.version !== final.model.version)
      return [
        rv('RV-002', { template: 'version-mismatch', file: path, pointer: childPointer('', checked.model.version) }),
      ];
    return replayFinding(expected, { path, checked, tag });
  });
}

/**
 * RV-009: the target changed files the migration or its cascade touches since the base. The inventory is not one of
 * them: it merges as an append-only list (AD §9.5), so every migration merged meanwhile would otherwise block the branch.
 */
export async function targetMoved(input: {
  git: GitContext;
  expected: ExpectedOk;
  target: { ref: string; commit: string };
}): Promise<string[]> {
  const base = input.expected.base.commit;
  if (base === undefined || base === input.target.commit) return [];
  const touched = new Set(input.expected.changed.filter((path) => path !== INVENTORY_FILE));
  const changed = await diffNameStatus(input.git, base, input.target.commit);
  return sortCodePoint(
    new Set(
      changed
        .flatMap((item) => [item.path, item.from].filter((path) => isString(path)))
        .filter((path) => touched.has(path)),
    ),
  );
}

function examples(ctx: StageContext, expected: ExpectedOk): Finding[] {
  const written = new Set(expected.changed);
  return ctx.earlier
    .filter((item) => item.rule === 'EX-005' && item.location.file !== undefined && written.has(item.location.file))
    .map((item) =>
      createFinding(MIGRATE_REGISTRY.require('RV-011'), {
        template: 'invalid',
        ...optional('file', item.location.file),
        ...optional('pointer', item.location.pointer),
        ...optional('range', item.location.range),
        ...optional('actual', item.actual),
      }),
    );
}

/** The file pointer of a node a change wrote (content pointer under the model file's current version). */
function writtenAt(ctx: StageContext, origin: { file: string; pointer: string }): FieldAt {
  const file = ctx.tree.files.get(origin.file);
  return { file: origin.file, pointer: `${file?.contentPointer ?? ''}${origin.pointer}` };
}

function changePointer(change: ChangeRef): string {
  return `/changes/${change.group}/${change.list}/${change.index}`;
}

/** RV-011 `field-without-example` (W): fields the migration added whose object has examples, none showing them. */
function fieldExamples(ctx: StageContext, open: OpenMigration, expected: ExpectedOk): Finding[] {
  const added = expected.applied.origins.filter(
    (origin) => origin.change.list === 'add' && parsePointer(origin.pointer)?.at(-2) === 'properties',
  );
  const fields = added.map((origin) => ({ ...writtenAt(ctx, origin), change: origin.change }));
  const uncovered = new Set(fieldsWithoutExample(ctx.assembled(), fields).map((field) => field.pointer + field.file));
  return fields
    .filter((field) => uncovered.has(field.pointer + field.file))
    .map((field) =>
      createFinding(MIGRATE_REGISTRY.require('RV-011'), {
        template: 'field-without-example',
        level: 'W',
        file: field.file,
        pointer: field.pointer,
        change: field.change,
        related: [{ file: open.file, pointer: changePointer(field.change), role: 'change' }],
      }),
    );
}

/** RV-012 `wrong-layer`: changes that constrain a value a type file owns. */
function layers(ctx: StageContext, open: OpenMigration, expected: ExpectedOk): Finding[] {
  return expected.applied.origins
    .filter((origin) => origin.change.list === 'add' || origin.change.list === 'update')
    .flatMap((origin) => {
      const owner = wrongLayer(ctx.tree, writtenAt(ctx, origin));
      if (owner === undefined) return [];
      return [
        createFinding(MIGRATE_REGISTRY.require('RV-012'), {
          template: 'wrong-layer',
          file: open.file,
          pointer: changePointer(origin.change),
          change: origin.change,
          related: [{ file: owner, role: 'owner' }],
        }),
      ];
    });
}

async function migrationRules(
  ctx: StageContext,
  situation: Situation,
  options: MigrationStageOptions,
): Promise<StageOutcome> {
  if (situation.kind === 'none') return unsupported(situation.reason);
  if (situation.kind === 'stopped') return stopped(situation, false);
  if (situation.kind === 'target') return { findings: [] };
  const { open, git } = situation;
  const expected = await situation.expected();
  if (!expected.ok) return { findings: expected.findings };
  const gate = await migrationGate({ expected, layout: layoutOf(ctx.manifest), tag: open.migration.tag });
  const target = options.target === undefined ? undefined : await resolveTarget(git, options.target);
  const moved = target === undefined ? [] : await targetMoved({ git, expected, target });
  return {
    findings: [
      ...gate.blocking,
      ...ineffective(open, expected),
      ...versionRules(ctx, expected, open.migration.tag),
      ...(await mergedModified(ctx.store, git, expected.base)),
      ...moved.map((file) => rv('RV-009', { template: 'target-changed', file })),
      ...examples(ctx, expected),
      ...fieldExamples(ctx, open, expected),
      ...layers(ctx, open, expected),
    ],
  };
}

/** The commit that started the tree: the one that created `migrations/.gitkeep`, else the first with `aspec.yaml`. */
export async function initCommit(git: GitContext): Promise<string | undefined> {
  for (const path of [`${MIGRATIONS_FOLDER}/.gitkeep`, 'aspec.yaml']) {
    const output = await runGit(git, ['log', '--diff-filter=A', '--format=%H', 'HEAD', '--', path], {
      okExitCodes: [128],
    });
    const commits = text(output)
      .split('\n')
      .filter((line) => line !== '');
    const oldest = commits.at(-1);
    if (oldest !== undefined) return oldest;
  }
  return undefined;
}

async function history(ctx: StageContext, options: MigrationStageOptions): Promise<StageOutcome> {
  if (options.verifyHistory !== true) return unsupported('history verification runs with --verify-history');
  if (options.git === undefined || !(await isWorkTree(options.git)))
    return unsupported('history verification needs a git repository');
  const start = await initCommit(options.git);
  if (start === undefined) return unsupported('no init commit found');
  const layout = layoutOf(ctx.manifest);
  const base = await readBase(options.git, start, layout);
  const migrations = await addedMigrations(ctx.store, base.inventory);
  const result = await replay({ base, migrations, layout });
  if (!result.ok) return { findings: result.findings };
  return { findings: await treeDifferences({ files: result.files, store: ctx.store, layout, rule: 'RV-017' }) };
}

/**
 * The three migration stages, sharing one computation of the open migration's expected tree per check run. Recorded
 * changes and the migration rules are mandatory: when one fails internally the check is
 * incomplete (exit 6), never a pass (they report `unsupported`, which is not a failure, where no migration is open).
 */
export function migrationStages(options: MigrationStageOptions): readonly Stage[] {
  const situation = memo(options);
  return [
    {
      id: 'recorded-changes',
      rules: RECORDED_RULES,
      needs: [],
      mandatory: true,
      run: async (ctx) => recordedChanges(ctx, await situation(ctx), options),
    },
    {
      id: 'migration-rules',
      rules: MIGRATION_RULES,
      needs: [],
      mandatory: true,
      run: async (ctx) => migrationRules(ctx, await situation(ctx), options),
    },
    { id: 'history', rules: ['RV-017'], needs: [], mandatory: false, run: (ctx) => history(ctx, options) },
  ];
}
