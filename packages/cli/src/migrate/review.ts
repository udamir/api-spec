/**
 * What the review commands (`diff`, `changelog`) need from the apply engine, in the shapes of the review module's hooks:
 * - `expectedTreeStore`: a migration's base store with the migration applied (MCD: the expected tree), as a store the
 *   review loads like any side: the base's files, the expected tree files and the inventory, and the migration file;
 * - `rangeRecordedChanges`: RV-016 for a revision range: the base revision with the range's migrations replayed in
 *   merge order, compared with the head revision (or the working tree).
 * A migration that does not apply is its first finding as an error (exit 1).
 */
import { MANIFEST_FILE, readManifest, type Layout } from '../layout/index.ts';
import type { Finding } from '../report/index.ts';
import { FsStore, GitTreeStore, MemoryStore, type FileStore } from '../store/index.ts';
import { AspecError, optional } from '../util/index.ts';
import type { GitContext } from '../vcs/index.ts';
import { applyToBase, baseOfStore, layoutOf, type ExpectedFailure } from './expected.ts';
import { parseMigration } from './format.ts';
import { migrationPath } from './inventory.ts';
import type { Migration } from './types.ts';
import { replay, treeDifferences } from './verify.ts';
import { writeMigration } from './write.ts';

/** The first finding of a migration that does not apply, as the error that stops the command. */
function notApplying(failure: ExpectedFailure): AspecError {
  const first = failure.findings[0];
  /* v8 ignore next -- a failure always carries at least one finding */
  if (first === undefined) return new AspecError('internal', { rule: 'RT-001', template: 'exception' });
  return new AspecError('findings', {
    rule: first.rule,
    template: first.message.template,
    ...optional('file', first.location.file),
    ...optional('pointer', first.location.pointer),
    ...optional('actual', first.actual),
    ...optional('expected', first.expected),
  });
}

async function layoutOfStore(store: FileStore): Promise<Layout | undefined> {
  const read = await readManifest(store, MANIFEST_FILE);
  return read.manifest === undefined ? undefined : layoutOf(read.manifest);
}

/** Every file of a store, keyed by path. */
async function filesOf(store: FileStore): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  for (const path of await store.list()) {
    const bytes = await store.read(path);
    /* v8 ignore next -- a listed file can be read */
    if (bytes !== undefined) files.set(path, bytes);
  }
  return files;
}

/**
 * The expected tree of `migration` on `base` as a store: the base's files with the tree files and the inventory the
 * migration produces (deleted files removed), and the migration file itself. A base without a manifest is returned
 * as it is (nothing to apply to).
 */
export async function expectedTreeStore(input: {
  readonly base: FileStore;
  readonly migration: Migration;
}): Promise<FileStore> {
  const layout = await layoutOfStore(input.base);
  if (layout === undefined) return input.base;
  const base = await baseOfStore(input.base, layout);
  const file = migrationPath(input.migration.tag);
  const expected = applyToBase({ base, migration: input.migration, file, layout });
  if (!expected.ok) throw notApplying(expected);
  const files = await filesOf(input.base);
  for (const path of expected.changed) {
    const bytes = expected.files.get(path);
    if (bytes === undefined) files.delete(path);
    else files.set(path, bytes);
  }
  files.set(file, new TextEncoder().encode(writeMigration(input.migration)));
  return new MemoryStore(Object.fromEntries(files));
}

async function openRevision(
  git: GitContext,
  rev: string | undefined,
): Promise<FileStore & { close?(): Promise<void> }> {
  return rev === undefined ? new FsStore(git.cwd) : GitTreeStore.open(git, rev);
}

/** The parsed migration files of `tags` in `store`; a missing or broken file is skipped (the diff reports it). */
async function rangeMigrations(store: FileStore, tags: readonly string[]) {
  const out: { file: string; migration: Migration }[] = [];
  for (const tag of tags) {
    const file = migrationPath(tag);
    const bytes = await store.read(file);
    const migration = bytes === undefined ? undefined : parseMigration(bytes, { file }).migration;
    if (migration !== undefined) out.push({ file, migration });
  }
  return out;
}

/**
 * RV-016 for a revision range (AD §13.1 section 2): the base revision with the range's migrations replayed in merge
 * order against the head revision (`undefined`: the working tree). A side without a manifest has nothing to verify.
 */
export async function rangeRecordedChanges(input: {
  readonly cwd: string;
  readonly base: string;
  readonly head?: string;
  readonly migrations: readonly string[];
}): Promise<readonly Finding[]> {
  const git: GitContext = { cwd: input.cwd };
  const base = await GitTreeStore.open(git, input.base);
  const head = await openRevision(git, input.head);
  try {
    const layout = await layoutOfStore(head);
    const baseLayout = await layoutOfStore(base);
    if (layout === undefined || baseLayout === undefined) return [];
    const start = await baseOfStore(base, layout, base.commit);
    const migrations = await rangeMigrations(head, input.migrations);
    const result = await replay({ base: start, migrations, layout });
    if (!result.ok) return result.findings;
    return await treeDifferences({ files: result.files, store: head, layout });
  } finally {
    await base.close();
    await head.close?.();
  }
}
