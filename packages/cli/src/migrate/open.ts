/**
 * The open migration (MCD §5.1, AD §6.1): the migration file in `migrations/` that is not merged yet, that is, not
 * listed in the inventory of the base. With a target (`--target`, the branch's upstream, `origin/HEAD`) a migration is
 * open when the target's inventory does not list it. Without one, a migration the working inventory does not list is
 * open, and so is the inventory's last migration when the inventory at its own base does not list it (it was applied
 * on this branch). Either way a migration that came into HEAD through a merge is not open: the first-parent commit that
 * added it to the inventory has another parent whose inventory lists it (on the target branch right after a merge the
 * HEAD tree's inventory is the base). `--migration <file>` names it explicitly. There is at most one (RV-005); none is
 * MN-002.
 */
import { INVENTORY_FILE, MIGRATIONS_FOLDER } from '../layout/index.ts';
import { createFinding, type Finding } from '../report/index.ts';
import type { FileStore } from '../store/index.ts';
import { checkRevision, firstParentLog, readFileAt, resolveRef, revParse, type GitContext } from '../vcs/index.ts';
import { parseMigration } from './format.ts';
import { parseInventory, tagOfPath } from './inventory.ts';
import { MIGRATE_REGISTRY } from './rules.ts';
import type { Migration } from './types.ts';

export interface Target {
  /** The revision as given or found (`origin/main`, `@{upstream}`) */
  readonly ref: string;
  readonly commit: string;
}

export interface OpenMigration {
  readonly ok: true;
  readonly file: string;
  readonly migration: Migration;
  /** The file's text (comment-preserving writes) */
  readonly text: string;
}

export type OpenResult = OpenMigration | { readonly ok: false; readonly findings: readonly Finding[] };

const DECODER = new TextDecoder();

/** The target: `--target`, else the branch's upstream, else `origin/HEAD`; `undefined` when none exists. */
export async function resolveTarget(git: GitContext, target?: string): Promise<Target | undefined> {
  if (target !== undefined) return { ref: target, commit: await resolveRef(git, checkRevision(target)) };
  for (const ref of ['@{upstream}', 'origin/HEAD']) {
    const commit = await revParse(git, ref);
    if (commit !== undefined) return { ref, commit };
  }
  return undefined;
}

/** The inventory tags of a commit (empty when it has no inventory). */
export async function inventoryAt(git: GitContext, commit: string): Promise<readonly string[]> {
  const bytes = await readFileAt(git, commit, INVENTORY_FILE);
  return bytes === undefined ? [] : parseInventory(bytes).tags;
}

/** Migration files of a store (`migrations/<name>.yaml`), in path order. */
export async function migrationFiles(store: FileStore): Promise<readonly string[]> {
  return (await store.list(MIGRATIONS_FOLDER)).filter((path) => tagOfPath(path) !== undefined);
}

async function storeInventory(store: FileStore): Promise<readonly string[]> {
  const bytes = await store.read(INVENTORY_FILE);
  return bytes === undefined ? [] : parseInventory(bytes).tags;
}

/**
 * Whether the inventory's last migration was applied on this branch (its base's inventory does not list it). A base
 * that is not available (a shallow clone, an unfetched branch) cannot show that the migration was merged: it counts as
 * applied here, so the migration stays open and its verification asks for the base (MN-009) instead of passing it as
 * merged.
 */
async function appliedHere(store: FileStore, git: GitContext, tag: string): Promise<boolean> {
  const bytes = await store.read(`${MIGRATIONS_FOLDER}/${tag}.yaml`);
  const base = bytes === undefined ? undefined : parseMigration(bytes).migration?.base;
  if (base === undefined) return false;
  if ((await revParse(git, base)) === undefined) return true;
  return !(await inventoryAt(git, base)).includes(tag);
}

/** Whether the inventory of any of the commits lists the tag. */
async function listedAt(git: GitContext, commits: readonly string[], tag: string): Promise<boolean> {
  for (const commit of commits) if ((await inventoryAt(git, commit)).includes(tag)) return true;
  return false;
}

/**
 * Whether HEAD got the migration through a merge: walking the first-parent commits that changed the inventory from the
 * newest, the commit that added the tag (its first parent does not list it) has another parent that lists it. A tag
 * HEAD does not list (added in the working tree), or added by a commit of this branch, was not merged.
 */
export async function mergedIntoHead(git: GitContext, tag: string): Promise<boolean> {
  const head = await revParse(git, 'HEAD');
  if (head === undefined) return false;
  const log = (await firstParentLog(git, head, INVENTORY_FILE)).toReversed();
  for (const entry of log) {
    if (!(await listedAt(git, [entry.commit], tag))) return false;
    if (await listedAt(git, entry.parents.slice(0, 1), tag)) continue;
    return listedAt(git, entry.parents.slice(1), tag);
  }
  /* v8 ignore next -- the oldest commit that changed the inventory created it, so its first parent lists nothing */
  return false;
}

function tagOf(path: string): string {
  /* v8 ignore next -- migration files have a tag in their name */
  return tagOfPath(path) ?? '';
}

async function notMerged(git: GitContext | undefined, paths: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const path of paths) if (git === undefined || !(await mergedIntoHead(git, tagOf(path)))) out.push(path);
  return out;
}

/** Paths of the open migrations. */
export async function openMigrationFiles(input: {
  readonly store: FileStore;
  readonly git?: GitContext;
  readonly target?: Target;
}): Promise<readonly string[]> {
  const files = await migrationFiles(input.store);
  const git = input.git;
  if (git !== undefined && input.target !== undefined) {
    const merged = new Set(await inventoryAt(git, input.target.commit));
    return notMerged(
      git,
      files.filter((path) => !merged.has(tagOf(path))),
    );
  }
  const inventory = await storeInventory(input.store);
  const listed = new Set(inventory);
  const last = inventory.at(-1);
  const lastOpen = last !== undefined && git !== undefined && (await appliedHere(input.store, git, last));
  const candidates = files.filter((path) => {
    const tag = tagOf(path);
    return !listed.has(tag) || (lastOpen && tag === last);
  });
  return notMerged(git, candidates);
}

function mnFinding(template: string, file?: string): Finding {
  return createFinding(MIGRATE_REGISTRY.require('MN-002'), {
    template,
    ...(file === undefined ? {} : { file }),
    command: 'aspec migration new <tag> "<title>"',
  });
}

/** Reads and parses one migration file. */
export async function readMigration(store: FileStore, file: string): Promise<OpenResult> {
  const bytes = await store.read(file);
  if (bytes === undefined) return { ok: false, findings: [mnFinding('migration-missing', file)] };
  const parsed = parseMigration(bytes, { file });
  if (parsed.migration === undefined) return { ok: false, findings: parsed.findings };
  return { ok: true, file, migration: parsed.migration, text: DECODER.decode(bytes) };
}

/** The open migration, or `--migration <file>`; MN-002 for none, RV-005 for several. */
export async function openMigration(input: {
  readonly store: FileStore;
  readonly git?: GitContext;
  readonly target?: Target;
  readonly file?: string;
}): Promise<OpenResult> {
  if (input.file !== undefined) return readMigration(input.store, input.file);
  const open = await openMigrationFiles(input);
  const [only, second] = open;
  if (only === undefined) return { ok: false, findings: [mnFinding('no-migration')] };
  if (second !== undefined) {
    const several = open.map((file) =>
      createFinding(MIGRATE_REGISTRY.require('RV-005'), { template: 'several-open', file, pointer: '' }),
    );
    return { ok: false, findings: several };
  }
  return readMigration(input.store, only);
}
