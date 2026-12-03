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
import { mkdir, open, readFile, readdir, rename, rm, rmdir } from 'node:fs/promises';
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

async function readOrMissing(path: string): Promise<Uint8Array | undefined> {
  try {
    return await readFile(path);
  } catch {
    return undefined;
  }
}

/** Writes a file durably: content, fsync, close. */
async function writeDurable(path: string, bytes: Uint8Array | string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const handle = await open(path, 'w');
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

async function backup(root: string, folder: string, operations: readonly JournalOperation[]): Promise<void> {
  for (const operation of operations) {
    const current = await readOrMissing(absolute(root, operation.path));
    if (current !== undefined) await writeDurable(join(folder, 'backup', String(operation.index)), current);
  }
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
  for (const operation of journal.operations.toReversed()) await rollbackOne(root, folder, operation);
  return journal.operations.map((operation) => operation.path);
}

export interface CommitInput {
  /** Absolute repository root */
  readonly root: string;
  /** Deterministic transaction id (folder name) */
  readonly id: string;
  readonly command: string;
  readonly changes: readonly StagedChange[];
}

/**
 * Applies the operations in order. The journal is not rewritten per operation: recovery rolls an `applying`
 * transaction back by the hashes of every operation, so a per-operation record would only cost a full journal write
 * and fsync each time (O(n²) bytes for n files).
 */
async function applyAll(input: CommitInput, journal: Journal): Promise<Journal> {
  for (const [index, change] of input.changes.entries()) {
    await applyOne(input.root, change, index);
    crashpoint(`txn-op-${index}`);
  }
  return { ...journal, done: input.changes.map((_, index) => index) };
}

/**
 * Writes the changes under the root through the journal. A failure rolls the transaction back before it is rethrown;
 * a crash point (a simulated crash) is rethrown as it is, leaving the journal for recovery.
 */
export async function commitJournaled(input: CommitInput): Promise<void> {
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
    const done = await applyAll(input, applying);
    await writeJournal(folder, { ...done, state: 'committed' });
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

/** The crash points of a commit of `count` changes, in order (`-written`: the new content or the removal is on disk). */
export function commitCrashpoints(count: number): readonly string[] {
  const perOperation = Array.from({ length: count }, (_, index) => [
    `txn-op-${index}-written`,
    `txn-op-${index}`,
  ]).flat();
  return ['txn-prepared', 'txn-backup', 'txn-applying', ...perOperation, 'txn-committed', 'txn-cleaned'];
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

const STATES: readonly JournalState[] = ['prepared', 'applying', 'committed'];

function journalOf(value: unknown): Journal | undefined {
  if (!isJson(value) || !isJsonObject(value) || value['format'] !== 'aspec-txn/1') return undefined;
  const state = STATES.find((item) => item === value['state']);
  const operations = value['operations'];
  if (state === undefined || !Array.isArray(operations)) return undefined;
  const command = value['command'];
  const id = value['id'];
  return {
    format: 'aspec-txn/1',
    id: typeof id === 'string' ? id : '',
    command: typeof command === 'string' ? command : 'unknown',
    state,
    operations: operations.flatMap(operationOf),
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

/** Recovers every interrupted transaction under the root (run first by every writing command). */
export async function recoverTransactions(root: string): Promise<readonly Recovered[]> {
  const base = join(root, ...TXN_FOLDER.split('/'));
  const ids = await readdir(base).catch((): string[] => []);
  const recovered: Recovered[] = [];
  for (const id of sortCodePoint(ids)) recovered.push(await recoverOne(root, id));
  if (ids.length > 0) await rm(base, { recursive: true, force: true });
  return recovered;
}
