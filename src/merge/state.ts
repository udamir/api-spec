/** Merge state (DD §6.14.10, Appendix B.3): `$(git rev-parse --git-path apispectree)/merge-state.json`. */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { keysMatch, type Operation, type OperationKey } from '../vcs/opstate.ts';
import type { Conflict, MergeEvent } from './types.ts';

export interface ConflictGroup { id: string; origin: string; identityPath: string; rule: string; members: string[] }

export interface MergeState {
  schema: 'apispectree-merge-state/1';
  key: OperationKey;
  labels?: Operation['labels'];
  files: Record<string, { events: MergeEvent[]; conflicts: string[]; fallback?: boolean }>;
  conflicts: Record<string, Conflict>;
  groups: Record<string, ConflictGroup>;
  savedStages?: Record<string, string[]>;
  notes?: string[];
}

export const stateDir = (gitDir: string) => join(gitDir, 'apispectree');
export const statePath = (gitDir: string) => join(stateDir(gitDir), 'merge-state.json');

export function emptyState(key: OperationKey, labels?: Operation['labels']): MergeState {
  return { schema: 'apispectree-merge-state/1', key, ...(labels ? { labels } : {}), files: {}, conflicts: {}, groups: {} };
}

export function readState(gitDir: string): MergeState | undefined {
  try { return JSON.parse(readFileSync(statePath(gitDir), 'utf8')) as MergeState; } catch { return undefined; }
}

/** Load the state for the current operation; a state with another key is set aside (returned in `stale`). */
export function loadState(gitDir: string, key: OperationKey, labels?: Operation['labels']): { state: MergeState; stale?: OperationKey } {
  const s = readState(gitDir);
  if (s && keysMatch(s.key, key)) return { state: s };
  const st = emptyState(key, labels);
  if (s) st.notes = [`stale merge state for ${JSON.stringify(s.key)} set aside`];
  return { state: st, ...(s ? { stale: s.key } : {}) };
}

/**
 * Atomic write: temp file, fsync, rename. The driver passes `fsync: false`: the rename alone keeps the file whole when
 * a driver is killed (HLD §6.4), and fsync costs ≈ 28 ms per call on macOS, ≈ 10 % of the per-file latency budget.
 */
export function saveState(gitDir: string, state: MergeState, opts: { fsync?: boolean } = {}): void {
  mkdirSync(stateDir(gitDir), { recursive: true });
  const p = statePath(gitDir);
  const tmp = `${p}.tmp`;
  const fd = openSync(tmp, 'w');
  try {
    writeSync(fd, JSON.stringify(state, null, 2) + '\n');
    if (opts.fsync !== false) fsyncSync(fd);
  } finally { closeSync(fd); }
  renameSync(tmp, p);
}

export function removeState(gitDir: string): boolean {
  const p = statePath(gitDir);
  if (!existsSync(p)) return false;
  rmSync(p);
  return true;
}

/** Exclusive lock for `merge` and `merge resolve` (O_EXCL). */
export function withLock<T>(gitDir: string, fn: () => T): T {
  mkdirSync(stateDir(gitDir), { recursive: true });
  const lock = join(stateDir(gitDir), 'merge-state.lock');
  let fd: number;
  try { fd = openSync(lock, 'wx'); } catch { throw new Error(`merge state is locked (${lock})`); }
  closeSync(fd);
  try {
    const r = fn();
    if (r instanceof Promise) return r.finally(() => rmSync(lock, { force: true })) as T;
    rmSync(lock, { force: true });
    return r;
  } catch (e) { rmSync(lock, { force: true }); throw e; }
}
