/**
 * Sync state (HLD §3.3 "Sync conflicts and their state", DD §6.13.12, Appendix B.2; M-62, M-66). Track D3.
 *
 * `<git-dir>/apispectree/sync-state.json` (schema `apispectree-sync-state/1`, key `sync:<source>:<newBaseSha256>`)
 * holds the conflicts and the pending record. The three inputs of every conflicted file and the pre-sync texts of every
 * written file are kept next to it in `sync-sides.json`, so `merge resolve` can re-merge a file and a re-run of sync
 * restarts from the same inputs.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { validateSyncState, type SyncRecord, type SyncState } from '../syncRecord.ts';
import type { FileSides, SyncConflict } from './merge.ts';

export interface SyncStateFile extends Omit<SyncState, 'conflicts'> { conflicts: SyncConflict[] }

export interface SyncSides {
  key: string;
  root: string;
  recordPath: string;
  files: Record<string, FileSides>;
  /** pre-sync text of every path the sync wrote (null = did not exist) */
  treeBefore: Record<string, string | null>;
}

export const syncStateDir = (gitDir: string) => join(gitDir, 'apispectree');
export const syncStatePath = (gitDir: string) => join(syncStateDir(gitDir), 'sync-state.json');
export const syncSidesPath = (gitDir: string) => join(syncStateDir(gitDir), 'sync-sides.json');

export function syncKey(source: string, newBaseSha: string): string { return `sync:${source}:${newBaseSha}`; }

function writeAtomic(p: string, text: string): void {
  const tmp = `${p}.tmp`;
  const fd = openSync(tmp, 'w');
  try { writeSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, p);
}

export function readSyncState(gitDir: string): { state: SyncStateFile; sides: SyncSides } | undefined {
  try {
    const state = JSON.parse(readFileSync(syncStatePath(gitDir), 'utf8')) as SyncStateFile;
    const sides = JSON.parse(readFileSync(syncSidesPath(gitDir), 'utf8')) as SyncSides;
    return { state, sides };
  } catch { return undefined; }
}

export function writeSyncState(gitDir: string, state: SyncStateFile, sides?: SyncSides): void {
  const errs = validateSyncState(state);
  if (errs.length) throw new Error(`sync state does not match its schema: ${errs.map((e) => `${e.path} ${e.message}`).join('; ')}`);
  mkdirSync(syncStateDir(gitDir), { recursive: true });
  if (sides) writeAtomic(syncSidesPath(gitDir), JSON.stringify(sides) + '\n');
  writeAtomic(syncStatePath(gitDir), JSON.stringify(state, null, 2) + '\n');
}

export function removeSyncState(gitDir: string): boolean {
  const had = existsSync(syncStatePath(gitDir));
  rmSync(syncStatePath(gitDir), { force: true });
  rmSync(syncSidesPath(gitDir), { force: true });
  return had;
}

export function newState(key: string, inputs: SyncState['inputs'], conflicts: SyncConflict[], groups: { id: string; members: string[] }[], pendingRecord: SyncRecord): SyncStateFile {
  return { schema: 'apispectree-sync-state/1', key, inputs, conflicts, groups, pendingRecord };
}
