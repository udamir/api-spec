/**
 * The profile's working copy: a git repository holding the generated input contract (`contract/openapi.yaml`), the tree
 * `init` writes, and what the profile adds after init (tree edits, migration files). Also the synthetic two-sided edit
 * of the largest tree file for the merge driver.
 */
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { readManifest, type Layout } from '../../src/layout/index.ts';
import {
  applyToBase,
  baseOfExpected,
  baseOfStore,
  layoutOf,
  migrationPath,
  writeMigration,
  type BaseTree,
  type Migration,
} from '../../src/migrate/index.ts';
import { FsStore } from '../../src/store/index.ts';
import { childPointer, getAtPointer, isJson, isJsonObject, type Json } from '../../src/util/index.ts';
import { parseYaml, serializeYaml } from '../../src/yaml/index.ts';
import { gitSandbox, type GitSandbox } from '../support/gitSandbox.ts';
import { patched } from '../support/patch.ts';
import { tempDir } from '../support/tempDir.ts';
import type { Generated, Profile, Scale, TreeEdit } from './profile.ts';

export const INPUT_FILE = 'contract/openapi.yaml';

/** Tree folders and files whose size describes the tree (AD §4.1). */
const TREE_ROOTS = ['api', 'schemas', 'types', 'examples', 'securitySchemes', 'openapi.yaml'];

export interface FileInfo {
  readonly path: string;
  readonly bytes: number;
  readonly lines: number;
}

export interface Workspace {
  readonly profile: Profile;
  readonly scale: Scale;
  readonly repo: GitSandbox;
  /** The repository root (where every step runs) */
  readonly dir: string;
  /** Scratch space outside the repository (probe files, merge inputs) */
  readonly scratch: string;
  readonly generated: Generated;
  /** Bytes of the input contract */
  readonly inputBytes: number;
  /** Measured after init */
  tree?: { readonly files: number; readonly bytes: number; readonly largest: FileInfo };
  merge?: MergeInputs;
  /** The init commit on `main` (histories `branch` and `merged`) */
  base?: string;
  /** Tag of the open migration on the ticket branch (history `branch`) */
  open?: string;
  remove(): Promise<void>;
}

/** Generates the profile's input (its scale's, or `generated`: a sweep size) into a fresh repository. */
export async function createWorkspace(
  profile: Profile,
  scale: Scale,
  generated: Generated = profile.generate(scale),
): Promise<Workspace> {
  const repo = await gitSandbox();
  const scratch = (await tempDir('aspec-load-')).path;
  const input = serializeYaml(generated.input);
  await repo.write({ [INPUT_FILE]: input });
  const remove = async (): Promise<void> => {
    await rm(repo.dir, { recursive: true, force: true });
    await rm(scratch, { recursive: true, force: true });
  };
  return { profile, scale, repo, dir: repo.dir, scratch, generated, inputBytes: Buffer.byteLength(input), remove };
}

async function walk(dir: string, prefix: string, out: string[]): Promise<void> {
  for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) await walk(dir, path, out);
    else if (entry.isFile()) out.push(path);
  }
}

/** Every file under the tree roots, as repository paths. */
export async function treeFiles(dir: string): Promise<string[]> {
  const files: string[] = [];
  for (const root of TREE_ROOTS) {
    const info = await stat(join(dir, root)).catch(() => undefined);
    if (info?.isDirectory() === true) await walk(dir, root, files);
    else if (info?.isFile() === true) files.push(root);
  }
  return files;
}

async function fileInfo(dir: string, path: string): Promise<FileInfo> {
  const text = await readFile(join(dir, path), 'utf8');
  return { path, bytes: Buffer.byteLength(text), lines: text.split('\n').length - 1 };
}

/** Total size of a directory's files. */
export async function directoryBytes(dir: string): Promise<number> {
  const files: string[] = [];
  await walk(dir, '', files);
  const sizes = await Promise.all(files.map(async (path) => (await stat(join(dir, path))).size));
  return sizes.reduce((sum, size) => sum + size, 0);
}

/** Size of the tree and its largest file (by bytes, then path). */
export async function measureTree(dir: string): Promise<NonNullable<Workspace['tree']>> {
  const files = await treeFiles(dir);
  const infos = await Promise.all(files.map((path) => fileInfo(dir, path)));
  const largest = infos.reduce<FileInfo | undefined>(
    (best, info) => (best === undefined || info.bytes > best.bytes ? info : best),
    undefined,
  );
  if (largest === undefined) throw new Error('init wrote no tree files');
  return { files: files.length, bytes: infos.reduce((sum, info) => sum + info.bytes, 0), largest };
}

function applyEdit(text: string, edit: TreeEdit): string {
  if (!text.includes(edit.find)) throw new Error(`${edit.file}: ${edit.find} not found`);
  return edit.all === true ? text.replaceAll(edit.find, edit.replace) : text.replace(edit.find, edit.replace);
}

/**
 * After init: checks that the files the profile addresses exist, applies its tree edits, writes its migration files
 * and measures the tree.
 */
export async function afterInit(workspace: Workspace): Promise<void> {
  const { dir, generated } = workspace;
  const missing: string[] = [];
  for (const file of new Set(generated.expectedFiles))
    if ((await stat(join(dir, file)).catch(() => undefined)) === undefined) missing.push(file);
  if (missing.length > 0) throw new Error(`init did not create ${missing.slice(0, 5).join(', ')} (${missing.length})`);
  for (const edit of generated.edits) {
    const path = join(dir, edit.file);
    await writeFile(path, applyEdit(await readFile(path, 'utf8'), edit));
  }
  await HISTORIES[workspace.profile.history ?? 'none'](workspace);
  workspace.tree = await measureTree(dir);
}

async function writeMigrationFile(dir: string, migration: Migration): Promise<void> {
  const path = join(dir, migrationPath(migration.tag));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, writeMigration(migration));
}

/** The migrations as authored files, nothing committed. */
async function noHistory(workspace: Workspace): Promise<void> {
  for (const migration of workspace.generated.migrations) await writeMigrationFile(workspace.dir, migration);
}

/** The init commit on `main`, branch `feature` checked out, the profile's migration open on it. */
async function branchHistory(workspace: Workspace): Promise<void> {
  const base = await workspace.repo.commit('init');
  workspace.base = base;
  await workspace.repo.branch('feature');
  for (const migration of workspace.generated.migrations) {
    await writeMigrationFile(workspace.dir, { ...migration, base });
    workspace.open ??= migration.tag;
  }
}

/** The init commit on `main`, then every migration applied in memory, written and committed in order. */
async function mergedHistory(workspace: Workspace): Promise<void> {
  const { dir, repo } = workspace;
  workspace.base = await repo.commit('init');
  const store = new FsStore(dir);
  const { manifest } = await readManifest(store);
  if (manifest === undefined) throw new Error('init wrote no valid aspec.yaml');
  const layout = layoutOf(manifest);
  let base = await baseOfStore(store, layout);
  for (const authored of workspace.generated.migrations) {
    const migration = { ...authored, base: await repo.rev('HEAD') };
    const file = migrationPath(migration.tag);
    const expected = applyToBase({ base, migration, file, layout });
    if (!expected.ok) throw new Error(`${migration.tag} does not apply: ${expected.findings[0]?.rule ?? ''}`);
    for (const path of expected.changed) {
      const bytes = expected.files.get(path);
      if (bytes === undefined) await rm(join(dir, path), { force: true });
      else await writeFile(join(dir, path), bytes);
    }
    await writeMigrationFile(dir, migration);
    await repo.commit(migration.tag);
    base = await baseOfExpected(expected, layout);
  }
}

const HISTORIES: Readonly<Record<NonNullable<Profile['history']>, (workspace: Workspace) => Promise<void>>> = {
  none: noHistory,
  branch: branchHistory,
  merged: mergedHistory,
};

/** How many merged migrations the ticket branch of the `rebase` step is behind the target (SCENARIO.md: 20). */
export const REBASE_BEHIND = 20;

/** The ticket migration the `rebase` step replays. */
export const REBASE_TAG = 'REBASE-1';

/** Writes the files an applied migration changed (absent: removed) and the migration file. */
async function writeApplied(dir: string, migration: Migration, layout: Layout, base: BaseTree): Promise<void> {
  const expected = applyToBase({ base, migration, file: migrationPath(migration.tag), layout });
  if (!expected.ok) throw new Error(`${migration.tag} does not apply: ${expected.findings[0]?.rule ?? ''}`);
  for (const path of expected.changed) {
    const bytes = expected.files.get(path);
    if (bytes === undefined) await rm(join(dir, path), { force: true });
    else await writeFile(join(dir, path), bytes);
  }
  await writeMigrationFile(dir, migration);
}

/** The ticket migration of the `rebase` step: a property on `file`, based on `fork`. */
function rebaseMigration(file: string, fork: string): Migration {
  const value = { type: 'string', description: 'On the ticket.' };
  return {
    migration: REBASE_TAG,
    tag: REBASE_TAG,
    title: 'Ticket behind the target',
    base: fork,
    changes: [{ file, add: [{ path: '/properties/rebased', value }] }],
  };
}

/**
 * The ticket branch of the `rebase` step (history `merged`): branch `feature` cut `REBASE_BEHIND` migrations before
 * the tip of `main`, tracking it, with migration `REBASE-1` applied and committed on it. The migration adds a
 * property to the file the last merged migration changed, so the replay meets a file the target changed (R4) and the
 * re-apply follows the target's versions.
 */
export async function prepareRebase(workspace: Workspace): Promise<void> {
  const { repo, dir, generated } = workspace;
  const file = generated.migrations.at(-1)?.changes[0]?.file;
  if (workspace.profile.history !== 'merged' || file === undefined) throw new Error('rebase needs a merged history');
  const fork = await repo.rev(`main~${Math.min(REBASE_BEHIND, generated.migrations.length)}`);
  await repo.git(['checkout', '--quiet', '-b', 'feature', fork]);
  await repo.git(['branch', '--quiet', '--set-upstream-to=main']);
  const store = new FsStore(dir);
  const { manifest } = await readManifest(store);
  if (manifest === undefined) throw new Error('no valid aspec.yaml at the fork');
  const layout = layoutOf(manifest);
  await writeApplied(dir, rebaseMigration(file, fork), layout, await baseOfStore(store, layout, fork));
  await repo.commit(REBASE_TAG);
  workspace.open = REBASE_TAG;
}

/** The `rebase` step's report: rebased onto the tip of `main`, the ticket's migration based on it. */
export async function checkRebased(workspace: Workspace, stdout: Buffer): Promise<void> {
  const report: unknown = JSON.parse(stdout.toString('utf8'));
  const data = isJson(report) && isJsonObject(report) ? report['data'] : undefined;
  const status = isJson(data) && isJsonObject(data) ? data['status'] : undefined;
  if (status !== 'rebased') throw new Error(`rebase ended ${JSON.stringify(status ?? null)}`);
  const text = await readFile(join(workspace.dir, migrationPath(REBASE_TAG)), 'utf8');
  if (!text.includes(`base: ${await workspace.repo.rev('main')}`))
    throw new Error(`${REBASE_TAG} is not based on main`);
}

/** The mark `migration capture`'s edit adds to a description; the captured migration must hold it. */
export const CAPTURE_MARK = '(captured by the load harness)';

/**
 * The edit `migration capture` records: the first `description` (or string leaf) of the capture file gets
 * `CAPTURE_MARK`. Without an open migration, an empty one (`CAPTURE-1`, based on the init commit) is written first,
 * as `migration new` would.
 */
export async function prepareCapture(workspace: Workspace): Promise<void> {
  if (workspace.base === undefined) throw new Error('migration capture needs the init commit (history branch)');
  if (workspace.open === undefined) {
    const tag = 'CAPTURE-1';
    await writeMigrationFile(workspace.dir, {
      migration: tag,
      tag,
      title: 'Captured edit',
      base: workspace.base,
      changes: [],
    });
    workspace.open = tag;
  }
  const file = workspace.profile.captureFile ?? workspace.generated.expectedFiles[0];
  if (file === undefined) throw new Error('no file to edit for migration capture');
  const path = join(workspace.dir, file);
  const parsed = parseYaml(await readFile(path, 'utf8'), { file });
  if (!parsed.ok) throw new Error(`${file} does not parse`);
  const pointer = editablePointers(parsed.value)[0];
  if (pointer === undefined) throw new Error(`${file}: no string leaf to edit`);
  await writeFile(path, serializeYaml(edited(parsed.value, pointer, CAPTURE_MARK), { header: parsed.hasHeader }));
}

/** The open migration file after capture: it must record the edit. */
export async function checkCaptured(workspace: Workspace): Promise<void> {
  const tag = workspace.open;
  if (tag === undefined) throw new Error('no open migration');
  const text = await readFile(join(workspace.dir, migrationPath(tag)), 'utf8');
  if (!text.includes(CAPTURE_MARK)) throw new Error(`${tag} does not record the captured edit`);
}

export interface MergeInputs {
  /** The repository path of the merged file */
  readonly path: string;
  readonly base: string;
  readonly current: string;
  readonly incoming: string;
  /** Text each side adds; a clean merge holds both */
  readonly marks: readonly [string, string];
}

/** Pointers of string leaves whose key passes `keep`, in document order. */
function stringPointers(value: Json, keep: (key: string) => boolean, pointer = '', out: string[] = []): string[] {
  if (typeof value !== 'object' || value === null) return out;
  for (const [key, child] of Object.entries(value)) {
    const next = childPointer(pointer, key);
    if (typeof child === 'string') {
      if (keep(key)) out.push(next);
    } else stringPointers(child, keep, next, out);
  }
  return out;
}

/** The `description` leaves, or any string leaf but references and aspec markers when there are fewer than two. */
function editablePointers(value: Json): string[] {
  const descriptions = stringPointers(value, (key) => key === 'description');
  if (descriptions.length >= 2) return descriptions;
  return stringPointers(value, (key) => key !== '$ref' && !key.startsWith('x-aspec'));
}

function edited(value: Json, pointer: string, mark: string): Json {
  const before = getAtPointer(value, pointer);
  return patched(value, pointer, `${typeof before === 'string' ? before : ''} ${mark}`);
}

/**
 * Three files for `aspec merge-file`: the largest tree file as base, one side changing its first `description` (or
 * string leaf), the other its last (a clean two-sided merge).
 */
export async function prepareMerge(workspace: Workspace, largest: FileInfo): Promise<MergeInputs> {
  const text = await readFile(join(workspace.dir, largest.path), 'utf8');
  const parsed = parseYaml(text, { file: largest.path });
  if (!parsed.ok) throw new Error(`${largest.path} does not parse`);
  const pointers = editablePointers(parsed.value);
  const first = pointers[0];
  const last = pointers.at(-1);
  if (first === undefined || last === undefined || first === last)
    throw new Error(`${largest.path}: needs two string leaves for the merge edit`);
  const marks: [string, string] = ['(edited on the current side)', '(edited on the incoming side)'];
  const header = parsed.hasHeader;
  const folder = join(workspace.scratch, 'merge');
  await mkdir(folder, { recursive: true });
  const files = {
    base: join(folder, 'base.yaml'),
    current: join(folder, 'current.yaml'),
    incoming: join(folder, 'incoming.yaml'),
  };
  await writeFile(files.base, text);
  await writeFile(files.current, serializeYaml(edited(parsed.value, first, marks[0]), { header }));
  await writeFile(files.incoming, serializeYaml(edited(parsed.value, last, marks[1]), { header }));
  return { path: largest.path, ...files, marks };
}
