/**
 * Journal, apply, rollback and recovery (DD §6.12.2, Appendix B.4, M-40).
 *
 * Apply: journal `prepared` → backups → `applying` → per operation write `<target>.apispectree-tmp`, fsync, rename
 * (retrying EPERM/EBUSY with backoff for up to 2 s) and record it in `done` → `committed` → delete the directory.
 * Recovery (every writing command runs it first): `prepared` → discard; `applying` → restore every operation from
 * `backup/` in reverse order and verify hashes; `committed` → finish the cleanup.
 */
import * as fs from 'node:fs';
import { dirname, join } from 'node:path';
import { codePointCompare, sha256 } from '../util/canon.ts';
import type { RepoPath } from '../store/store.ts';
import { boundary as crashBoundary } from '../util/crashpoint.ts';

export const TXN_DIR = '.apispectree/txn';

export interface JournalOp { i: number; action: 'create' | 'update' | 'delete'; path: RepoPath; before: string | null; after: string | null; backup?: string }
export interface Journal { schema: 'apispectree-txn/1'; txnId: string; command: string; gate: string; state: 'prepared' | 'applying' | 'committed'; ops: JournalOp[]; done: number[] }

/** File operations, injectable so tests can simulate locked files (Windows EPERM/EBUSY) on any platform. */
export interface FsOps {
  rename(from: string, to: string): void;
  writeFileSync(path: string, data: string | Uint8Array): void;
}
export const realFs: FsOps = {
  rename: (a, b) => fs.renameSync(a, b),
  writeFileSync: (p, d) => {
    const fd = fs.openSync(p, 'w');
    try { fs.writeSync(fd, typeof d === 'string' ? Buffer.from(d, 'utf8') : d); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  },
};

export interface ApplyHooks {
  fs?: FsOps;
  boundary?: (name: string) => void;
  /** total retry budget for EPERM/EBUSY (ms), default 2000 */
  retryMs?: number;
}

function sleepSync(ms: number): void { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

export function renameWithRetry(ops: FsOps, from: string, to: string, budgetMs = 2000): { retries: number } {
  let wait = 10;
  let spent = 0;
  let retries = 0;
  for (;;) {
    try { ops.rename(from, to); return { retries }; } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if ((code !== 'EPERM' && code !== 'EBUSY') || spent >= budgetMs) throw e;
      sleepSync(wait);
      spent += wait;
      retries++;
      wait = Math.min(wait * 2, 250);
    }
  }
}

function writeJournal(dir: string, j: Journal, ops: FsOps): void {
  const tmp = join(dir, 'journal.json.tmp');
  ops.writeFileSync(tmp, JSON.stringify(j, null, 2) + '\n');
  fs.renameSync(tmp, join(dir, 'journal.json'));
}

export interface ApplyResult { txnId: string; retries: number }

export class ApplyError extends Error {
  constructor(message: string, readonly rolledBack: boolean) { super(message); }
}

/** Apply file writes (`null` = delete) with a journal. On failure the transaction is rolled back before throwing. */
export function applyJournaled(root: string, txnId: string, command: string, gate: string, writes: Map<RepoPath, string | null>, hooks: ApplyHooks = {}): ApplyResult {
  const fops = hooks.fs ?? realFs;
  const b = (name: string) => { hooks.boundary?.(name); crashBoundary(name); };
  const dir = join(root, TXN_DIR, txnId);
  fs.mkdirSync(join(dir, 'backup'), { recursive: true });
  const ops: JournalOp[] = [...writes.keys()].sort(codePointCompare).map((path, i) => {
    const abs = join(root, path);
    const exists = fs.existsSync(abs);
    const before = exists ? sha256(fs.readFileSync(abs)) : null;
    const content = writes.get(path)!;
    return { i, action: content === null ? 'delete' : exists ? 'update' : 'create', path, before, after: content === null ? null : sha256(content), ...(exists ? { backup: `backup/${i}` } : {}) };
  });
  const j: Journal = { schema: 'apispectree-txn/1', txnId, command, gate, state: 'prepared', ops, done: [] };
  writeJournal(dir, j, fops);
  b('txn-prepared');
  for (const op of ops) if (op.backup) fops.writeFileSync(join(dir, op.backup), fs.readFileSync(join(root, op.path)));
  b('txn-backup');
  j.state = 'applying';
  writeJournal(dir, j, fops);
  b('txn-applying');
  let retries = 0;
  try {
    for (const op of ops) {
      const abs = join(root, op.path);
      const content = writes.get(op.path);
      if (content === null || content === undefined) {
        fs.rmSync(abs, { force: true });
        removeEmptyParents(root, dirname(op.path));
      } else {
        fs.mkdirSync(dirname(abs), { recursive: true });
        const tmp = `${abs}.apispectree-tmp`;
        fops.writeFileSync(tmp, content);
        b(`txn-op-${op.i}-written`);
        retries += renameWithRetry(fops, tmp, abs, hooks.retryMs).retries;
      }
      j.done.push(op.i);
      writeJournal(dir, j, fops);
      b(`txn-op-${op.i}`);
    }
  } catch (e) {
    rollback(root, dir, j);
    fs.rmSync(dir, { recursive: true, force: true });
    throw new ApplyError(`apply failed and was rolled back: ${(e as Error).message}`, true);
  }
  j.state = 'committed';
  writeJournal(dir, j, fops);
  b('txn-committed');
  fs.rmSync(dir, { recursive: true, force: true });
  b('txn-cleaned');
  return { txnId, retries };
}

function removeEmptyParents(root: string, rel: string): void {
  let d = rel;
  while (d && d !== '.' && d !== '/') {
    const abs = join(root, d);
    try { if (fs.readdirSync(abs).length) return; fs.rmdirSync(abs); } catch { return; }
    d = dirname(d);
  }
}

function rollback(root: string, dir: string, j: Journal): string[] {
  const touched: string[] = [];
  for (const op of [...j.ops].reverse()) {
    const abs = join(root, op.path);
    fs.rmSync(`${abs}.apispectree-tmp`, { force: true });
    if (op.before !== null) {
      const cur = fs.existsSync(abs) ? sha256(fs.readFileSync(abs)) : null;
      if (cur !== op.before) {
        fs.mkdirSync(dirname(abs), { recursive: true });
        const tmp = `${abs}.apispectree-rollback`;
        fs.copyFileSync(join(dir, op.backup!), tmp);
        fs.renameSync(tmp, abs);
      }
      const after = sha256(fs.readFileSync(abs));
      if (after !== op.before) throw new Error(`rollback verification failed for ${op.path}`);
    } else if (fs.existsSync(abs)) {
      fs.rmSync(abs, { force: true });
      removeEmptyParents(root, dirname(op.path));
    }
    touched.push(op.path);
  }
  return touched;
}

export interface Recovered { txnId: string; command: string; state: string; action: 'rolled-back' | 'discarded' | 'completed'; files: string[] }

/** Recover interrupted transactions (run first by every writing command). */
export function recoverTransactions(root: string): Recovered[] {
  const base = join(root, TXN_DIR);
  if (!fs.existsSync(base)) return [];
  const out: Recovered[] = [];
  for (const id of fs.readdirSync(base).sort(codePointCompare)) {
    const dir = join(base, id);
    const jf = join(dir, 'journal.json');
    let j: Journal | undefined;
    try { j = JSON.parse(fs.readFileSync(jf, 'utf8')) as Journal; } catch { j = undefined; }
    if (!j || j.state === 'prepared') {
      out.push({ txnId: id, command: j?.command ?? 'unknown', state: j?.state ?? 'unwritten', action: 'discarded', files: [] });
    } else if (j.state === 'applying') {
      const files = rollback(root, dir, j);
      out.push({ txnId: id, command: j.command, state: j.state, action: 'rolled-back', files });
    } else {
      out.push({ txnId: id, command: j.command, state: j.state, action: 'completed', files: j.ops.map((o) => o.path) });
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  if (!fs.readdirSync(base).length) fs.rmSync(base, { recursive: true, force: true });
  return out;
}
