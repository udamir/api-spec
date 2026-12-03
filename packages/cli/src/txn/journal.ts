/**
 * Journaled commit with rollback (AD §11.4, MCD §3 principle 5): a crash leaves the old state or the new one, never a
 * mix. The journal lives in `.aspec/txn/<id>/`:
 *
 * 1. `prepared`: the journal lists every operation with the hashes before and after;
 * 2. backups of every file that exists are written, then the state becomes `applying`;
 * 3. per operation: the new content is written to `<file>.aspec-tmp` with fsync and renamed over the file (or the
 *    file is removed); the journal is not rewritten per operation (recovery works from the hashes);
 * 4. `committed` (recording every operation as done), then the folder is removed.
 *
 * Recovery (run first by every transaction): `prepared` is discarded (nothing was touched), `applying` is rolled back
 * from the backups and verified by hash, `committed` is cleaned up. Crash points mark every boundary.
 */
import { mkdir, open, readFile, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  AspecError,
  CrashpointError,
  crashpoint,
  isJson,
  isJsonObject,
  sha256,
  sortCodePoint,
  type Sha256,
} from '../util/index.ts';
import { asciiFold } from '../store/index.ts';
import { assertAllInside, isWritablePath } from './inside.ts';
import type { StagedChange } from './overlay.ts';

export const TXN_FOLDER = '.aspec/txn';
export const JOURNAL_FILE = 'journal.json';
const TEMP_SUFFIX = '.aspec-tmp';

type JournalState = 'prepared' | 'applying' | 'committed';

interface JournalOperation {
  readonly index: number;
  readonly path: string;
  readonly before: Sha256 | null;
  readonly after: Sha256 | null;
}

interface Journal {
  readonly format: 'aspec-txn/1';
  readonly id: string;
  readonly command: string;
  readonly state: JournalState;
  readonly operations: readonly JournalOperation[];
  readonly done: readonly number[];
}

/** What recovery did with an interrupted transaction. */
export interface Recovered {
  readonly id: string;
  readonly command: string;
  readonly action: 'discarded' | 'rolled-back' | 'completed';
  readonly files: readonly string[];
}

function absolute(root: string, path: string): string {
  return join(root, ...path.split('/'));
}

/** Error codes of a path that holds no file (missing, below a file, or a folder: writing there fails and rolls back). */
const MISSING_CODES: ReadonlySet<unknown> = new Set(['EISDIR', 'ENOENT', 'ENOTDIR']);

/**
 * The file's bytes, or `undefined` when it does not exist. Any other failure (a file that cannot be read) is rethrown:
 * taken for a missing file, it would be journaled as created and removed by a rollback (code-005).
 */
async function readOrMissing(path: string): Promise<Uint8Array | undefined> {
  try {
    return await readFile(path);
  } catch (error) {
    if (MISSING_CODES.has(Reflect.get(Object(error), 'code'))) return undefined;
    throw error;
  }
}

/**
 * Writes a file durably: content, fsync, close. The file is created exclusively after any entry at the path is removed,
 * so a symbolic link planted there (a temporary name in a cloned repository) is replaced, never followed.
 */
async function writeDurable(path: string, bytes: Uint8Array | string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await rm(path, { force: true });
  const handle = await open(path, 'wx');
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function writeJournal(folder: string, journal: Journal): Promise<void> {
  const temporary = join(folder, `${JOURNAL_FILE}${TEMP_SUFFIX}`);
  await writeDurable(temporary, `${JSON.stringify(journal, null, 2)}\n`);
  await rename(temporary, join(folder, JOURNAL_FILE));
}

async function removeEmptyParents(root: string, path: string): Promise<void> {
  for (let folder = dirname(path); folder !== '.' && folder !== ''; folder = dirname(folder)) {
    const entries = await readdir(absolute(root, folder)).catch(() => undefined);
    if (entries === undefined || entries.length > 0) return;
    await rmdir(absolute(root, folder));
  }
}

async function operationsOf(root: string, changes: readonly StagedChange[]): Promise<JournalOperation[]> {
  return Promise.all(
    changes.map(async (change, index) => {
      const current = await readOrMissing(absolute(root, change.path));
      return {
        index,
        path: change.path,
        before: current === undefined ? null : sha256(current),
        after: change.bytes === null ? null : sha256(change.bytes),
      };
    }),
  );
}

async function backupOne(root: string, folder: string, operation: JournalOperation): Promise<void> {
  const current = await readOrMissing(absolute(root, operation.path));
  if (current !== undefined) await writeDurable(join(folder, 'backup', String(operation.index)), current);
}

/**
 * Durable copies of the files the commit replaces or removes, `ATOMIC_BATCH` at a time: each is fsynced, but the
 * fsyncs of a batch overlap (an apply that cascades over thousands of existing files waited on one fsync after the
 * other). All of them are on disk before the journal says `applying`.
 */
async function backup(root: string, folder: string, operations: readonly JournalOperation[]): Promise<void> {
  // a file that did not exist is rolled back by removing it, never from a backup (and a new tree has thousands)
  const existing = operations.filter((item) => item.before !== null);
  for (let start = 0; start < existing.length; start += ATOMIC_BATCH)
    await settleAll(existing.slice(start, start + ATOMIC_BATCH).map((item) => backupOne(root, folder, item)));
}

async function applyOne(root: string, change: StagedChange, index: number): Promise<void> {
  const target = absolute(root, change.path);
  if (change.bytes === null) {
    await rm(target, { force: true });
    crashpoint(`txn-op-${index}-written`);
    await removeEmptyParents(root, change.path);
    return;
  }
  await writeDurable(`${target}${TEMP_SUFFIX}`, change.bytes);
  crashpoint(`txn-op-${index}-written`);
  await rename(`${target}${TEMP_SUFFIX}`, target);
}

async function rollbackOne(root: string, folder: string, operation: JournalOperation): Promise<void> {
  const target = absolute(root, operation.path);
  await rm(`${target}${TEMP_SUFFIX}`, { force: true });
  const current = await readOrMissing(target);
  if (operation.before === null) {
    if (current !== undefined) await rm(target, { force: true });
    await removeEmptyParents(root, operation.path);
    return;
  }
  if (current !== undefined && sha256(current) === operation.before) return;
  const saved = await readOrMissing(join(folder, 'backup', String(operation.index)));
  if (saved === undefined || sha256(saved) !== operation.before)
    throw new AspecError('internal', { rule: 'RT-001', template: 'exception', file: operation.path });
  await writeDurable(`${target}${TEMP_SUFFIX}`, saved);
  await rename(`${target}${TEMP_SUFFIX}`, target);
}

async function rollback(root: string, folder: string, journal: Journal): Promise<readonly string[]> {
  await assertAllInside(root, journal.operations);
  for (const operation of journal.operations.toReversed()) await rollbackOne(root, folder, operation);
  return journal.operations.map((operation) => operation.path);
}

/**
 * How the operations reach the disk (AD §8.3 step 11). `journaled`: each new content is written to a temporary file,
 * fsynced and renamed over the file, one operation after the other. `atomic`, for large trees: the same temporary file
 * and rename per file, without the per-file fsync (which dominates a commit of thousands of files), written in
 * parallel batches, then one fsync per touched folder. Both keep the journal, the backups and recovery: a crash leaves
 * an `applying` journal that the next transaction rolls back by hashes. What `atomic` gives up is the per-file fsync:
 * after a power loss (not a process crash) a file renamed into place may have lost its content even though the
 * journal says `committed`.
 */
export type Durability = 'journaled' | 'atomic';

/** AD §8.3 step 11: trees over this many files may be written with per-file atomic writes (`atomic`). */
export const ATOMIC_WRITE_THRESHOLD = 1000;

/** Files an atomic commit writes at the same time. */
export const ATOMIC_BATCH = 32;

export interface CommitInput {
  /** Absolute repository root */
  readonly root: string;
  /** Deterministic transaction id (folder name) */
  readonly id: string;
  readonly command: string;
  readonly changes: readonly StagedChange[];
  /** Default `journaled` */
  readonly durability?: Durability;
}

/**
 * Applies the operations in order. The journal is not rewritten per operation: recovery rolls an `applying`
 * transaction back by the hashes of every operation, so a per-operation record would only cost a full journal write
 * and fsync each time (O(n²) bytes for n files).
 */
async function applyJournaled(input: CommitInput): Promise<void> {
  for (const [index, change] of input.changes.entries()) {
    await applyOne(input.root, change, index);
    crashpoint(`txn-op-${index}`);
  }
}

/** Waits for every promise, then rethrows the first failure (no write is left running behind a rollback). */
async function settleAll(promises: readonly Promise<void>[]): Promise<void> {
  const failed = (await Promise.allSettled(promises)).find((result) => result.status === 'rejected');
  if (failed !== undefined) throw failed.reason;
}

/** The folders of a path from its parent up to the root (`''`), each once. */
function addFolders(folders: Set<string>, path: string): void {
  for (let folder = dirname(path); !folders.has(folder); folder = dirname(folder)) {
    folders.add(folder);
    if (folder === '.') return;
  }
}

/** One file written atomically without fsync: temporary file, rename. */
async function writeAtomic(root: string, change: StagedChange & { readonly bytes: Uint8Array }): Promise<void> {
  const target = absolute(root, change.path);
  await mkdir(dirname(target), { recursive: true });
  await rm(`${target}${TEMP_SUFFIX}`, { force: true });
  await writeFile(`${target}${TEMP_SUFFIX}`, change.bytes, { flag: 'wx' });
  await rename(`${target}${TEMP_SUFFIX}`, target);
}

/** Flushes a folder's entries (the renames into it); a folder that is gone, or cannot be opened (Windows), is skipped. */
async function syncFolder(path: string): Promise<void> {
  const handle = await open(path, 'r').catch(() => undefined);
  if (handle === undefined) return;
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Removes files one by one, each emptied folder with it. */
async function deleteAll(root: string, deletions: readonly StagedChange[], folders: Set<string>): Promise<void> {
  for (const change of deletions) {
    addFolders(folders, change.path);
    await rm(absolute(root, change.path), { force: true });
    await removeEmptyParents(root, change.path);
  }
}

/**
 * Per-file atomic writes (`atomic`): the writes in parallel batches (crash point `txn-batch-<n>` after each), then the
 * deletions one by one (so no folder is removed while a write into it is running), then one fsync per folder touched.
 * The deletion of a case-only rename (a deleted path equal to a written one after ASCII folding) runs before the
 * writes: on a case-insensitive file system both name one file.
 */
async function applyAtomic(input: CommitInput): Promise<void> {
  const folders = new Set<string>();
  const writes = input.changes.flatMap((change) => (change.bytes === null ? [] : [{ ...change, bytes: change.bytes }]));
  const written = new Set(writes.map((change) => asciiFold(change.path)));
  const deletions = input.changes.filter((item) => item.bytes === null);
  const early = deletions.filter((change) => written.has(asciiFold(change.path)));
  await deleteAll(input.root, early, folders);
  for (let start = 0; start < writes.length; start += ATOMIC_BATCH) {
    const batch = writes.slice(start, start + ATOMIC_BATCH);
    for (const change of batch) addFolders(folders, change.path);
    await settleAll(batch.map((change) => writeAtomic(input.root, change)));
    crashpoint(`txn-batch-${start / ATOMIC_BATCH}`);
  }
  await deleteAll(
    input.root,
    deletions.filter((change) => !early.includes(change)),
    folders,
  );
  crashpoint('txn-written');
  for (const folder of sortCodePoint([...folders])) await syncFolder(absolute(input.root, folder));
  crashpoint('txn-synced');
}

const APPLY: Readonly<Record<Durability, (input: CommitInput) => Promise<void>>> = {
  journaled: applyJournaled,
  atomic: applyAtomic,
};

let committing = 0;

/**
 * Whether a commit is writing files now. The process entry defers a cancellation (SIGINT, SIGTERM) until it is false,
 * so a cancelled command leaves the old tree or the new one, not a journal to recover.
 */
export function commitInFlight(): boolean {
  return committing > 0;
}

/**
 * Writes the changes under the root through the journal. A failure rolls the transaction back before it is rethrown;
 * a crash point (a simulated crash) is rethrown as it is, leaving the journal for recovery.
 */
export async function commitJournaled(input: CommitInput): Promise<void> {
  committing += 1;
  try {
    await commitSteps(input);
  } finally {
    committing -= 1;
  }
}

async function commitSteps(input: CommitInput): Promise<void> {
  const folder = join(input.root, ...TXN_FOLDER.split('/'), input.id);
  await rm(folder, { recursive: true, force: true });
  const operations = await operationsOf(input.root, input.changes);
  const prepared: Journal = {
    format: 'aspec-txn/1',
    id: input.id,
    command: input.command,
    state: 'prepared',
    operations,
    done: [],
  };
  await writeJournal(folder, prepared);
  crashpoint('txn-prepared');
  await backup(input.root, folder, operations);
  crashpoint('txn-backup');
  const applying: Journal = { ...prepared, state: 'applying' };
  await writeJournal(folder, applying);
  crashpoint('txn-applying');
  try {
    await APPLY[input.durability ?? 'journaled'](input);
    await writeJournal(folder, { ...applying, state: 'committed', done: input.changes.map((_, index) => index) });
  } catch (error) {
    if (error instanceof CrashpointError) throw error;
    await rollback(input.root, folder, applying);
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
  crashpoint('txn-committed');
  await rm(folder, { recursive: true, force: true });
  await removeEmptyParents(input.root, `${TXN_FOLDER}/${input.id}`);
  crashpoint('txn-cleaned');
}

/**
 * The crash points of a commit of `count` changes, in order. `journaled`: per operation (`-written`: the new content
 * or the removal is on disk). `atomic`: per batch of `writes` written files, after the deletions, after the folder
 * fsyncs.
 */
export function commitCrashpoints(
  count: number,
  durability: Durability = 'journaled',
  writes = count,
): readonly string[] {
  const applying =
    durability === 'journaled'
      ? Array.from({ length: count }, (_, index) => [`txn-op-${index}-written`, `txn-op-${index}`]).flat()
      : [
          ...Array.from({ length: Math.ceil(writes / ATOMIC_BATCH) }, (_, index) => `txn-batch-${index}`),
          'txn-written',
          'txn-synced',
        ];
  return ['txn-prepared', 'txn-backup', 'txn-applying', ...applying, 'txn-committed', 'txn-cleaned'];
}

function isHash(item: unknown): item is Sha256 | null {
  return item === null || typeof item === 'string';
}

function operationOf(operation: unknown): JournalOperation[] {
  if (!isJsonObject(operation)) return [];
  const { index, path, before, after } = operation;
  return typeof index === 'number' && typeof path === 'string' && isHash(before) && isHash(after)
    ? [{ index, path, before, after }]
    : [];
}

/** A journal is untrusted input (it may come with a cloned repository): one unsafe path discards all of it. */
function safeOperations(operations: unknown): JournalOperation[] | undefined {
  if (!Array.isArray(operations)) return undefined;
  const parsed = operations.flatMap(operationOf);
  return parsed.every((operation) => isWritablePath(operation.path)) ? parsed : undefined;
}

const STATES: readonly JournalState[] = ['prepared', 'applying', 'committed'];

function journalOf(value: unknown): Journal | undefined {
  if (!isJson(value) || !isJsonObject(value) || value['format'] !== 'aspec-txn/1') return undefined;
  const state = STATES.find((item) => item === value['state']);
  const operations = safeOperations(value['operations']);
  if (state === undefined || operations === undefined) return undefined;
  const command = value['command'];
  const id = value['id'];
  return {
    format: 'aspec-txn/1',
    id: typeof id === 'string' ? id : '',
    command: typeof command === 'string' ? command : 'unknown',
    state,
    operations,
    done: [],
  };
}

async function recoverOne(root: string, id: string): Promise<Recovered> {
  const folder = join(root, ...TXN_FOLDER.split('/'), id);
  const text = await readOrMissing(join(folder, JOURNAL_FILE));
  let journal: Journal | undefined;
  try {
    journal = text === undefined ? undefined : journalOf(JSON.parse(new TextDecoder().decode(text)));
  } catch {
    journal = undefined;
  }
  const recovered = await recoveryAction(root, folder, journal);
  await rm(folder, { recursive: true, force: true });
  return { id, command: journal?.command ?? 'unknown', ...recovered };
}

async function recoveryAction(
  root: string,
  folder: string,
  journal: Journal | undefined,
): Promise<Pick<Recovered, 'action' | 'files'>> {
  if (journal === undefined || journal.state === 'prepared') return { action: 'discarded', files: [] };
  if (journal.state === 'committed')
    return { action: 'completed', files: journal.operations.map((operation) => operation.path) };
  return { action: 'rolled-back', files: await rollback(root, folder, journal) };
}

/** A transaction interrupted while it was writing (`applying`): the working tree may be half-written. */
export interface PendingTransaction {
  readonly id: string;
  readonly command: string;
  readonly files: readonly string[];
}

async function pendingOne(root: string, id: string): Promise<PendingTransaction[]> {
  const text = await readOrMissing(join(root, ...TXN_FOLDER.split('/'), id, JOURNAL_FILE));
  let journal: Journal | undefined;
  try {
    journal = text === undefined ? undefined : journalOf(JSON.parse(new TextDecoder().decode(text)));
  } catch {
    journal = undefined;
  }
  if (journal?.state !== 'applying') return [];
  return [{ id, command: journal.command, files: journal.operations.map((operation) => operation.path) }];
}

/**
 * The interrupted transactions under the root that left the working tree half-written, read without touching anything
 * (AD §11.4, D4): read-only commands report them; only writing commands recover. A `prepared` journal (nothing written
 * yet), a `committed` one (everything written) and one that does not parse leave the tree whole.
 */
export async function pendingTransactions(root: string): Promise<readonly PendingTransaction[]> {
  const ids = await readdir(join(root, ...TXN_FOLDER.split('/'))).catch((): string[] => []);
  const pending: PendingTransaction[] = [];
  for (const id of sortCodePoint(ids)) pending.push(...(await pendingOne(root, id)));
  return pending;
}

/** Recovers every interrupted transaction under the root (run first by every writing command). */
export async function recoverTransactions(root: string): Promise<readonly Recovered[]> {
  const base = join(root, ...TXN_FOLDER.split('/'));
  const ids = await readdir(base).catch((): string[] => []);
  const recovered: Recovered[] = [];
  for (const id of sortCodePoint(ids)) recovered.push(await recoverOne(root, id));
  if (ids.length > 0) await rm(base, { recursive: true, force: true });
  return recovered;
}
