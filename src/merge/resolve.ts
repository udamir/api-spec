/**
 * `apicli merge resolve`, `merge status [--trailers]`, `merge --abort-state` (DD §6.14.9 M-55, §6.12.5, P-9, P-13).
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rootContextForKind } from '../oas/context.ts';
import { parseYaml } from '../yaml/parse.ts';
import { deepEqual } from '../util/canon.ts';
import { git } from '../vcs/git.ts';
import { FsStore, GitTreeStore } from '../store/store.ts';
import { OverlayStore } from '../txn/overlay.ts';
import { conflictKey, InvalidTakeError, mergeFile, type Decision } from './engine.ts';
import { fileKindFromPath } from './kind.ts';
import { getByIdPath, readSide, withoutPaths } from './model.ts';
import { takeSide } from './render.ts';
import { checkStore, isBlocking, mappedFingerprint } from './check.ts';
import { operationContext, type OpContext } from './tree.ts';
import { loadState, readState, removeState, saveState, withLock, type MergeState } from './state.ts';
import type { Conflict, Take } from './types.ts';

export interface ResolveOptions { take?: Take; valueFile?: string; done?: boolean; by?: string }
export interface ResolveResult { exitCode: number; message: string; resolved: string[]; rejected?: { id: string; reason: string }[]; open: number }

const ENGINE_RULES = new Set(['MG-001', 'MG-002', 'MG-003', 'MG-006', 'MG-007', 'MG-013']);

async function userName(cwd: string): Promise<string> {
  const r = await git(cwd, ['config', '--get', 'user.name'], { allowFail: true });
  return r.code === 0 && r.stdout.trim() ? r.stdout.trim() : 'unknown';
}

async function stageText(cwd: string, stage: number, p: string): Promise<string | undefined> {
  const r = await git(cwd, ['show', `:${stage}:${p}`], { allowFail: true });
  return r.code === 0 ? r.stdout : undefined;
}

/** Decisions already made for a file (earlier resolutions stay applied when the file is re-rendered). */
function decisionsFor(state: MergeState, file: string, extra?: [Conflict, Decision]): Map<string, Decision> {
  const m = new Map<string, Decision>();
  for (const c of Object.values(state.conflicts)) {
    if (c.file !== file || c.state !== 'resolved' || !c.resolution) continue;
    const r = c.resolution as { take?: string; value?: unknown };
    if (r.take === 'value') m.set(conflictKey(c.rule, c.identityPath), { value: (c as Conflict & { resolvedValue?: unknown }).resolvedValue });
    else if (r.take) m.set(conflictKey(c.rule, c.identityPath), { take: r.take as Take });
  }
  if (extra) m.set(conflictKey(extra[0].rule, extra[0].identityPath), extra[1]);
  return m;
}

interface Planned { file: string; text: string; conflict: Conflict; decision: Decision }

/** Plan the rewrite of one engine conflict and run the resolution check (DD §6.12.5). */
async function planEngineResolution(cwd: string, top: string, ctx: OpContext, state: MergeState, c: Conflict, d: Decision, valueForCheck: unknown): Promise<Planned | { reason: string }> {
  const base = await stageText(cwd, 1, c.file);
  const cur = await stageText(cwd, ctx.stageOf.current, c.file);
  const inc = await stageText(cwd, ctx.stageOf.incoming, c.file);
  if (cur === undefined || inc === undefined) return { reason: `${c.file} is no longer unmerged in the index` };
  const kind = fileKindFromPath(c.file);
  const rootCtx = rootContextForKind(kind);
  const before = mergeFile(base, cur, inc, kind, { file: c.file, resolutions: decisionsFor(state, c.file) });
  let after;
  try { after = mergeFile(base, cur, inc, kind, { file: c.file, resolutions: decisionsFor(state, c.file, [c, d]) }); } catch (e) {
    if (e instanceof InvalidTakeError) return { reason: e.message };
    throw e;
  }
  // 1. the result parses (the current side where markers remain)
  const parsed = parseYaml(after.clean ? after.text : takeSide(after.text, 'current'));
  if (!parsed.ok) return { reason: 'resolution result does not parse' };
  const newVal = readSide(after.clean ? after.text : takeSide(after.text, 'current'), rootCtx).value;
  const prevVal = before.value;
  const paths = c.nodes ?? [c.identityPath];
  // 2. the resolved node equals the chosen value
  if (c.rule === 'MG-013') {
    if ('value' in d) {
      if (!deepEqual(getByIdPath(newVal, rootCtx, c.identityPath), valueForCheck)) return { reason: 'value file changes nodes outside the linked pair of this conflict' };
    } else {
      const side = d.take === 'current' ? 'current' : d.take === 'incoming' ? 'incoming' : 'base';
      const sideContainer = c.values?.[side];
      for (const n of c.nodes ?? []) {
        const rel = c.identityPath === '' ? n : n.slice(c.identityPath.length + 1);
        const want = getByIdPath(sideContainer, 'Schema', rel);
        const got = getByIdPath(newVal, rootCtx, n);
        if (rootCtx === 'Schema' && !deepEqual(got, want)) return { reason: `linked node ${n} does not equal the chosen side` };
      }
    }
  } else if (!c.identityPath.includes('#') && c.rule !== 'MG-006') {
    const got = getByIdPath(newVal, rootCtx, c.identityPath);
    if (!deepEqual(got, valueForCheck)) return { reason: `resolved node ${c.identityPath} does not equal the chosen value` };
  }
  // 3. every other node equals the automatic merge result
  if (!deepEqual(withoutPaths(newVal, rootCtx, paths), withoutPaths(prevVal, rootCtx, paths))) return { reason: 'resolution changes nodes outside the conflict' };
  return { file: c.file, text: after.text, conflict: c, decision: d };
}

function chosenValue(c: Conflict, take: Take): unknown {
  if (take === 'both') {
    const cv = c.values?.current;
    const iv = c.values?.incoming;
    if (c.rule === 'MG-007' && typeof cv === 'string' && typeof iv === 'string') return cv.endsWith('\n') || cv === '' ? cv + iv : `${cv}\n${iv}`;
    if (Array.isArray(cv) && Array.isArray(iv)) return [...cv, ...iv.filter((x) => !cv.some((y) => deepEqual(x, y)))];
    if (cv && iv && typeof cv === 'object' && typeof iv === 'object') return { ...(cv as object), ...(iv as object) };
    return undefined;
  }
  return c.values?.[take];
}

/** Track D3 hook: the sync state is read when no git operation is in progress (HLD §3.3). */
async function syncModule(cwd: string): Promise<typeof import('../split/sync/resolve.ts') | undefined> {
  try { const m = await import('../split/sync/resolve.ts'); return (await m.hasSyncState(cwd)) ? m : undefined; } catch { return undefined; }
}

export async function mergeResolve(cwd: string, target: string, opts: ResolveOptions): Promise<ResolveResult> {
  const oc = await operationContext(cwd);
  if ('error' in oc) { const s = await syncModule(cwd); if (s) return s.syncResolve(cwd, target, opts); }
  if ('error' in oc) return { exitCode: 2, message: oc.error, resolved: [], open: 0 };
  const top = (await git(cwd, ['rev-parse', '--show-toplevel'])).stdout.trim();
  const by = opts.by ?? (await userName(cwd));
  return withLock(oc.gitDir, async () => {
    const { state, stale } = loadState(oc.gitDir, oc.op.key);
    if (stale) return { exitCode: 2, message: 'the merge state belongs to another operation; run apicli merge first', resolved: [], open: 0 };
    const group = state.groups[target];
    const ids = group ? group.members.filter((m) => state.conflicts[m]?.state === 'open') : [target];
    if (!ids.length || ids.some((id) => !state.conflicts[id])) return { exitCode: 2, message: `unknown conflict or group ${target}`, resolved: [], open: countOpen(state) };
    let value: unknown;
    if (opts.valueFile) {
      const p = parseYaml(readFileSync(opts.valueFile, 'utf8'));
      if (!p.ok) return { exitCode: 2, message: `value file does not parse: ${p.diagnostics.map((x) => x.rule).join(', ')}`, resolved: [], open: countOpen(state) };
      value = p.doc.toJS();
    }
    const plans: Planned[] = [];
    const rejected: { id: string; reason: string }[] = [];
    const fileLevel: { c: Conflict; take: Take }[] = [];
    const done: Conflict[] = [];
    for (const id of ids) {
      const c = state.conflicts[id]!;
      if (c.state !== 'open') { rejected.push({ id, reason: 'already resolved' }); continue; }
      if (opts.done) {
        if (existsSync(join(top, c.file)) && parseYaml(readFileSync(join(top, c.file), 'utf8')).diagnostics.some((x) => x.rule === 'IN-004')) { rejected.push({ id, reason: 'file still has conflict markers' }); continue; }
        done.push(c);
        continue;
      }
      if (opts.take && !c.validTakes.includes(opts.take)) { rejected.push({ id, reason: `--take ${opts.take} is not valid for ${c.rule} (valid: ${c.validTakes.join(', ') || 'none'})` }); continue; }
      if (!opts.take && opts.valueFile === undefined) { rejected.push({ id, reason: 'one of --take, --value-file or --done is required' }); continue; }
      if (c.rule === 'MG-002' && c.identityPath === '') { if (opts.take) fileLevel.push({ c, take: opts.take }); else rejected.push({ id, reason: '--value-file is not supported for file-level conflicts' }); continue; }
      if (!ENGINE_RULES.has(c.rule)) { rejected.push({ id, reason: `${c.rule} is resolved by editing the tree and --done` }); continue; }
      const d: Decision = opts.valueFile !== undefined ? { value } : { take: opts.take! };
      const want = opts.valueFile !== undefined ? value : chosenValue(c, opts.take!);
      const plan = await planEngineResolution(cwd, top, oc, state, c, d, want);
      if ('reason' in plan) rejected.push({ id, reason: plan.reason });
      else plans.push(plan);
    }
    if (rejected.length) return { exitCode: 2, message: rejected.map((r) => `${r.id}: ${r.reason}`).join('; '), resolved: [], rejected, open: countOpen(state) };
    // re-check: no blocking finding that neither parent had (same method as the post-merge check)
    const overlay = new Map<string, string | null>();
    for (const p of plans) overlay.set(p.file, p.text);
    if (plans.length && plans.every((p) => !parseYaml(p.text).diagnostics.some((x) => x.rule === 'IN-004'))) {
      const beforeC = await checkStore(new FsStore(top));
      const afterC = await checkStore(new OverlayStore(new FsStore(top), overlay));
      const known = new Set(beforeC.findings.map((f) => mappedFingerprint(f)));
      const newBlocking = afterC.findings.filter(isBlocking).filter((f) => !known.has(mappedFingerprint(f)) && !f.rule.startsWith('IN-'));
      if (newBlocking.length) {
        const parents = await parentFingerprints(cwd, oc);
        const reg = newBlocking.filter((f) => !parents.has(mappedFingerprint(f)));
        if (reg.length) return { exitCode: 2, message: `resolution introduces blocking findings: ${reg.map((f) => `${f.rule} ${f.location.file}`).join(', ')}`, resolved: [], open: countOpen(state) };
      }
    }
    // apply
    for (const p of plans) {
      const abs = join(top, p.file);
      writeFileSync(abs + '.apicli-tmp', p.text);
      renameSync(abs + '.apicli-tmp', abs);
      const c = state.conflicts[p.conflict.id]!;
      c.state = 'resolved';
      c.resolution = { take: 'take' in p.decision ? p.decision.take : 'value', ...(opts.valueFile ? { valueFile: opts.valueFile } : {}), by };
      if ('value' in p.decision) (c as Conflict & { resolvedValue?: unknown }).resolvedValue = p.decision.value;
    }
    for (const { c, take } of fileLevel) {
      const keep = take === 'base' ? c.values?.base !== undefined : c.values?.[take as 'current' | 'incoming'] !== undefined;
      if (keep) {
        const stage = take === 'base' ? 1 : oc.stageOf[take as 'current' | 'incoming'];
        const t = await stageText(cwd, stage, c.file);
        if (t !== undefined) writeFileSync(join(top, c.file), t);
      } else await git(cwd, ['rm', '-q', '-f', '--', c.file]);
      c.state = 'resolved';
      c.resolution = { take, by };
    }
    for (const c of done) { c.state = 'resolved'; c.resolution = { take: 'done', by }; }
    const resolvedIds = [...plans.map((p) => p.conflict.id), ...fileLevel.map((x) => x.c.id), ...done.map((c) => c.id)];
    // group bookkeeping: a member resolved alone leaves the group
    for (const g of Object.values(state.groups)) {
      if (g.id === target) continue;
      const before = g.members.length;
      g.members = g.members.filter((m) => !resolvedIds.includes(m));
      if (g.members.length !== before) for (const id of resolvedIds) { const c = state.conflicts[id]; if (c) delete c.groupId; }
      if (g.members.length < 2) { for (const m of g.members) { const c = state.conflicts[m]; if (c) delete c.groupId; } delete state.groups[g.id]; }
    }
    saveState(oc.gitDir, state);
    const open = countOpen(state);
    let exitCode = open ? 7 : 0;
    if (!open) {
      const chk = await checkStore(new FsStore(top));
      if (chk.findings.some(isBlocking)) exitCode = 1;
    }
    return { exitCode, message: `resolved ${resolvedIds.length}`, resolved: resolvedIds, open };
  });
}

async function parentFingerprints(cwd: string, oc: OpContext): Promise<Set<string>> {
  const out = new Set<string>();
  for (const rev of [oc.revs.current, oc.revs.incoming]) {
    const s = new GitTreeStore(cwd, rev);
    for (const f of (await checkStore(s)).findings) out.add(mappedFingerprint(f));
    s.close();
  }
  return out;
}

const countOpen = (s: MergeState) => Object.values(s.conflicts).filter((c) => c.state === 'open').length;

export interface StatusResult { exitCode: number; open: Conflict[]; resolved: Conflict[]; groups: MergeState['groups']; trailers: string[]; message?: string }

/** `apicli merge status [--trailers]` (P-13: `Apispectree-Decision: <conflict-id> <take> by <name>`). */
export async function mergeStatus(cwd: string): Promise<StatusResult> {
  const oc = await operationContext(cwd);
  if ('error' in oc) { const s = await syncModule(cwd); if (s) { const r = await s.syncStatus(cwd); return { exitCode: r.exitCode, open: r.open as unknown as Conflict[], resolved: r.resolved as unknown as Conflict[], groups: Object.fromEntries(r.groups.map((g) => [g.id, { id: g.id, origin: '', identityPath: '', rule: 'SP-002', members: g.members }])), trailers: r.trailers, message: `sync state ${r.key}` }; } }
  if ('error' in oc) return { exitCode: 2, open: [], resolved: [], groups: {}, trailers: [], message: oc.error };
  const s = readState(oc.gitDir);
  const { state, stale } = loadState(oc.gitDir, oc.op.key);
  if (!s || stale) return { exitCode: 0, open: [], resolved: [], groups: {}, trailers: [], message: 'no merge state for the current operation' };
  const cs = Object.values(state.conflicts);
  const open = cs.filter((c) => c.state === 'open');
  const resolved = cs.filter((c) => c.state === 'resolved');
  const trailers = resolved.map((c) => `Apispectree-Decision: ${c.id} ${c.resolution?.take ?? 'custom'} by ${c.resolution?.by ?? 'unknown'}`);
  return { exitCode: open.length ? 7 : 0, open, resolved, groups: state.groups, trailers };
}

/** `apicli merge --abort-state`: remove apicli's state without touching git. */
export async function abortState(cwd: string): Promise<boolean> {
  const oc = await operationContext(cwd);
  const gd = 'error' in oc ? (await git(cwd, ['rev-parse', '--absolute-git-dir'])).stdout.trim() : oc.gitDir;
  const merge = removeState(gd);
  let sync = false;
  try { sync = (await import('../split/sync/state.ts')).removeSyncState(gd); } catch { /* sync module unavailable */ }
  return merge || sync;
}
