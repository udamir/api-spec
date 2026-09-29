/**
 * `merge resolve`, `merge status` and `merge --abort-state` on the sync state (HLD §3.3: they read the sync state when
 * no git merge, rebase or cherry-pick is in progress). Resolving the last conflict writes the pending sync record with
 * the post-sync tree digest (DD §6.13.12). Track D3.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { git } from '../../vcs/git.ts';
import { conflictKey, InvalidTakeError, type Decision } from '../../merge/engine.ts';
import { readSide } from '../../merge/model.ts';
import { rootContextForKind } from '../../oas/context.ts';
import { parseYaml } from '../../yaml/parse.ts';
import { serializeValue } from '../../yaml/serialize.ts';
import { FsStore, sourceDigest } from '../../store/store.ts';
import { serializeSyncRecord } from '../syncRecord.ts';
import type { Take } from '../../merge/types.ts';
import { mergeSyncFile, type SyncConflict } from './merge.ts';
import { readSyncState, removeSyncState, writeSyncState, type SyncSides, type SyncStateFile } from './state.ts';
import { setByIdPath } from './values.ts';

export interface SyncResolveOptions { take?: Take; valueFile?: string; done?: boolean; by?: string }
export interface SyncResolveResult { exitCode: number; message: string; resolved: string[]; rejected?: { id: string; reason: string }[]; open: number; recordWritten?: string; source: 'sync' }

async function gitDirOf(cwd: string): Promise<string | undefined> {
  const r = await git(cwd, ['rev-parse', '--absolute-git-dir'], { allowFail: true });
  return r.code === 0 ? r.stdout.trim() : undefined;
}
async function topOf(cwd: string): Promise<string> { return (await git(cwd, ['rev-parse', '--show-toplevel'])).stdout.trim(); }

export async function hasSyncState(cwd: string): Promise<boolean> {
  const gd = await gitDirOf(cwd);
  return !!gd && !!readSyncState(gd);
}

function writeFile(abs: string, text: string | null): void {
  if (text === null) { rmSync(abs, { force: true }); return; }
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs + '.apicli-tmp', text);
  renameSync(abs + '.apicli-tmp', abs);
}

const countOpen = (s: SyncStateFile) => s.conflicts.filter((c) => c.state === 'open').length;

/** Text of one file after all decisions made so far (plus an extra one). */
export function fileAfterDecisions(state: SyncStateFile, sides: SyncSides, file: string, extra?: [SyncConflict, Decision]): string | null {
  const s = sides.files[file];
  if (!s) throw new Error(`no sync inputs recorded for ${file}`);
  const mine = state.conflicts.filter((c) => c.file === file);
  const decided = (c: SyncConflict): Decision | undefined => {
    if (extra && extra[0].id === c.id) return extra[1];
    if (c.state !== 'resolved' || !c.resolution) return undefined;
    const r = c.resolution as { take?: string; value?: unknown };
    return r.take === 'value' ? { value: r.value } : r.take && r.take !== 'done' ? { take: r.take as Take } : undefined;
  };
  // file-level decisions
  const fileLevel = mine.find((c) => c.identityPath === '' && (c.mg === 'MG-002' || c.rule === 'SP-005'));
  if (fileLevel) {
    const d = decided(fileLevel);
    const take = d && 'take' in d ? d.take : 'current';
    const t = take === 'incoming' ? s.incoming : take === 'base' ? s.base : s.current;
    return t ?? null;
  }
  if (mine.some((c) => c.rule === 'SP-005')) {
    const ctx = rootContextForKind(s.kind);
    const cur = readSide(s.current!, ctx);
    let v = cur.value;
    for (const c of mine) {
      const d = decided(c);
      if (!d) continue;
      if ('value' in d) v = setByIdPath(v, ctx, c.identityPath, d.value);
      else if (d.take === 'incoming') v = setByIdPath(v, ctx, c.identityPath, c.values?.incoming);
    }
    return serializeValue(v, ctx, { comments: cur.header.comments, links: cur.header.links.map((l) => ({ kind: l.kind, target: l.target })) });
  }
  const decisions = new Map<string, Decision>();
  for (const k of s.docTakes) decisions.set(k, { take: 'incoming' });
  for (const c of mine) { const d = decided(c); if (d) decisions.set(conflictKey(c.mg ?? c.rule, c.identityPath), d); }
  return mergeSyncFile(file, s.kind, s.base, s.current!, s.incoming!, decisions).text;
}

/** Write the pending record (with the post-sync digest) and drop the state. */
export async function completeSync(top: string, gitDir: string, state: SyncStateFile, sides: SyncSides): Promise<string | undefined> {
  const rec = state.pendingRecord;
  if (!rec) { removeSyncState(gitDir); return undefined; }
  const digest = await sourceDigest(new FsStore(top), sides.root, 'apispectree.yaml');
  const out = { ...rec, postSyncTreeDigest: `sha256:${digest}` };
  writeFile(join(top, sides.recordPath), serializeSyncRecord(out));
  removeSyncState(gitDir);
  return sides.recordPath;
}

export async function syncResolve(cwd: string, target: string, opts: SyncResolveOptions): Promise<SyncResolveResult> {
  const gd = await gitDirOf(cwd);
  const loaded = gd ? readSyncState(gd) : undefined;
  if (!gd || !loaded) return { exitCode: 2, message: 'no sync state', resolved: [], open: 0, source: 'sync' };
  const { state, sides } = loaded;
  const top = await topOf(cwd);
  const group = state.groups.find((g) => g.id === target);
  const ids = group ? group.members : [target];
  const byId = new Map(state.conflicts.map((c) => [c.id, c]));
  if (ids.some((id) => !byId.has(id))) return { exitCode: 2, message: `unknown conflict or group ${target}`, resolved: [], open: countOpen(state), source: 'sync' };
  let value: unknown;
  if (opts.valueFile) {
    const p = parseYaml(readFileSync(opts.valueFile, 'utf8'));
    if (!p.ok) return { exitCode: 2, message: 'value file does not parse', resolved: [], open: countOpen(state), source: 'sync' };
    value = p.doc.toJS();
  }
  const by = opts.by ?? ((await git(cwd, ['config', '--get', 'user.name'], { allowFail: true })).stdout.trim() || 'unknown');
  const rejected: { id: string; reason: string }[] = [];
  const texts = new Map<string, string | null>();
  const done: SyncConflict[] = [];
  const decisions: [SyncConflict, Decision][] = [];
  for (const id of ids) {
    const c = byId.get(id)!;
    if (c.state !== 'open') { if (!group) rejected.push({ id, reason: 'already resolved' }); continue; }
    if (opts.done) {
      const abs = join(top, c.file);
      if (existsSync(abs) && parseYaml(readFileSync(abs, 'utf8')).diagnostics.some((x) => x.rule === 'IN-004')) { rejected.push({ id, reason: 'file still has conflict markers' }); continue; }
      done.push(c);
      continue;
    }
    if (!opts.take && opts.valueFile === undefined) { rejected.push({ id, reason: 'one of --take, --value-file or --done is required' }); continue; }
    if (opts.take && !c.validTakes.includes(opts.take)) { rejected.push({ id, reason: `--take ${opts.take} is not valid for ${c.mg ?? c.rule} (valid: ${c.validTakes.join(', ') || 'none'})` }); continue; }
    decisions.push([c, opts.valueFile !== undefined ? { value } : { take: opts.take! }]);
  }
  if (rejected.length) return { exitCode: 2, message: rejected.map((r) => `${r.id}: ${r.reason}`).join('; '), resolved: [], rejected, open: countOpen(state), source: 'sync' };
  // apply decisions one by one on a working copy of the state
  const work: SyncStateFile = JSON.parse(JSON.stringify(state));
  const wById = new Map(work.conflicts.map((c) => [c.id, c]));
  for (const [c, d] of decisions) {
    try {
      const t = fileAfterDecisions(work, sides, c.file, [wById.get(c.id)!, d]);
      texts.set(c.file, t);
      if (t === null) for (const r of c.related ?? []) texts.set(r, null);
    } catch (e) {
      if (e instanceof InvalidTakeError) return { exitCode: 2, message: `${c.id}: ${e.message}`, resolved: [], rejected: [{ id: c.id, reason: e.message }], open: countOpen(state), source: 'sync' };
      throw e;
    }
    const w = wById.get(c.id)!;
    w.state = 'resolved';
    w.resolution = 'value' in d ? { take: 'value', value: d.value, by } : { take: d.take, by };
  }
  for (const c of done) { const w = wById.get(c.id)!; w.state = 'resolved'; w.resolution = { take: 'done', by }; }
  for (const [f, t] of texts) writeFile(join(top, f), t);
  const resolved = [...decisions.map(([c]) => c.id), ...done.map((c) => c.id)];
  for (const g of work.groups) g.members = g.members.filter((m) => group?.id === g.id || !resolved.includes(m));
  work.groups = work.groups.filter((g) => g.members.length >= 2 || g.id === group?.id);
  const open = countOpen(work);
  if (!open) {
    const rec = await completeSync(top, gd, work, sides);
    return { exitCode: 0, message: `resolved ${resolved.length}; sync complete`, resolved, open: 0, ...(rec ? { recordWritten: rec } : {}), source: 'sync' };
  }
  writeSyncState(gd, work);
  return { exitCode: 7, message: `resolved ${resolved.length}`, resolved, open, source: 'sync' };
}

export async function syncStatus(cwd: string): Promise<{ exitCode: number; open: SyncConflict[]; resolved: SyncConflict[]; groups: { id: string; members: string[] }[]; trailers: string[]; key?: string; source: 'sync' }> {
  const gd = await gitDirOf(cwd);
  const loaded = gd ? readSyncState(gd) : undefined;
  if (!loaded) return { exitCode: 0, open: [], resolved: [], groups: [], trailers: [], source: 'sync' };
  const open = loaded.state.conflicts.filter((c) => c.state === 'open');
  const resolved = loaded.state.conflicts.filter((c) => c.state === 'resolved');
  const trailers = resolved.map((c) => `Apispectree-Decision: ${c.id} ${(c.resolution as { take?: string })?.take ?? 'custom'} by ${(c.resolution as { by?: string })?.by ?? 'unknown'}`);
  return { exitCode: open.length ? 7 : 0, open, resolved, groups: loaded.state.groups, trailers, key: loaded.state.key, source: 'sync' };
}

export async function syncAbortState(cwd: string): Promise<boolean> {
  const gd = await gitDirOf(cwd);
  return gd ? removeSyncState(gd) : false;
}
