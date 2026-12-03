/**
 * The open migration (MCD §5.1, AD §6.1): the migration file in `migrations/` that is not merged yet. With a target
 * (`--target`, the branch's upstream, `origin/HEAD`) a migration is open when the target's inventory does not list it.
 * Without one, a migration the working inventory does not list is open, and so is the inventory's last migration when
 * the inventory at its own base does not list it (it was applied on this branch). `--migration <file>` names it
 * explicitly. There is at most one (RV-005); none is MN-002.
 */
import { INVENTORY_FILE, MIGRATIONS_FOLDER } from '../layout/index.ts';
import { createFinding, type Finding } from '../report/index.ts';
import type { FileStore } from '../store/index.ts';
import { checkRevision, readFileAt, resolveRef, revParse, type GitContext } from '../vcs/index.ts';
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

/** Whether the inventory's last migration was applied on this branch (its base's inventory does not list it). */
async function appliedHere(store: FileStore, git: GitContext, tag: string): Promise<boolean> {
  const bytes = await store.read(`${MIGRATIONS_FOLDER}/${tag}.yaml`);
  const base = bytes === undefined ? undefined : parseMigration(bytes).migration?.base;
  if (base === undefined || (await revParse(git, base)) === undefined) return false;
  return !(await inventoryAt(git, base)).includes(tag);
}

/** Paths of the open migrations. */
export async function openMigrationFiles(input: {
  readonly store: FileStore;
  readonly git?: GitContext;
  readonly target?: Target;
}): Promise<readonly string[]> {
  const files = await migrationFiles(input.store);
  if (input.git !== undefined && input.target !== undefined) {
    const merged = new Set(await inventoryAt(input.git, input.target.commit));
    /* v8 ignore next -- migration files have a tag in their name */
    return files.filter((path) => !merged.has(tagOfPath(path) ?? ''));
  }
  const inventory = await storeInventory(input.store);
  const listed = new Set(inventory);
  const last = inventory.at(-1);
  const lastOpen = last !== undefined && input.git !== undefined && (await appliedHere(input.store, input.git, last));
  return files.filter((path) => {
    /* v8 ignore next -- migration files have a tag in their name */
    const tag = tagOfPath(path) ?? '';
    return !listed.has(tag) || (lastOpen && tag === last);
  });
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
