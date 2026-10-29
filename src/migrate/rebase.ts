/**
 * Realignment by replay (Migrations design §7): the branch's migration is replayed on the new baseline; renames and
 * moves made on `main` meanwhile retarget its operations (R2); elements changed on both sides are merged at element
 * level by the semantic engine (R4) or become conflicts (K1–K5) written into the migration; `resolve` records the
 * author's decision (§7.4).
 */
import { canonicalJson, clone, codePointCompare, isPlainObject, sha256 } from '../util/canon.ts';
import { cloneState, type Prim, type TreeState } from '../change/state.ts';
import { mergeValues } from '../merge/engine.ts';
import { classifyModel } from '../layout/tree.ts';
import type { Change, ConflictBlock, ConflictKind, Intent, Migration, NormChange, Rebased, Resolution } from './types.ts';
import { applyChange, compile } from './normalize.ts';
import { ctxAt, eqv, getAt, under } from './idpath.ts';
import { applyChangePrims, ctxOf, entitiesOf, normalizeRouteText, resolvedEndpointsOf, stateValue, stripDerived } from './model.ts';
import { opDef } from './ops/index.ts';
import { parseMigration, serializeMigration, seqString } from './file.ts';
import { baseState, entriesAfter, lastSeq, readApplied, readPending } from './history.ts';
import { loadState, manifestText, type Workspace } from './workspace.ts';
import { newBlockingFindings } from './apply.ts';
import { breakingEndpoints } from '../entity/version.ts';

/** Operations whose effect on main's new content is intended (they carry an intent, §7.3). */
const INTENT_OPS = new Set(['renameEntity', 'renameField', 'moveEndpoint', 'versionEndpoint', 'forkEntity']);

export interface MainMigration { seq: string; migration: string; ticket: string; normalized: NormChange[] }

export type CaseId = 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | ConflictKind;

export interface RebaseResult {
  migration: Migration;
  aligned: boolean;
  conflicts: ConflictBlock[];
  cases: { change: string; case: CaseId; detail?: string }[];
  written: boolean;
  /** the old base came from git history or by undoing later migrations (P12) */
  oldBaseVia?: 'git' | 'undo' | 'given';
  state: TreeState;
}

// ---------------------------------------------------------------------------------------------------------------
// renames made on main

export interface RenameMap {
  entities: Map<string, string>;
  views: Map<string, string>;
  endpoints: Map<string, string>;
  /** entity (new name) → field from → to */
  fields: Map<string, Map<string, string>>;
  /** file moves old → new */
  files: Map<string, string>;
  /** file renames new → old */
  back: Map<string, string>;
}

export function renamesOf(main: MainMigration[]): RenameMap {
  const r: RenameMap = { entities: new Map(), views: new Map(), endpoints: new Map(), fields: new Map(), files: new Map(), back: new Map() };
  const chain = <K>(m: Map<K, K>, from: K, to: K) => { for (const [k, v] of m) if (v === from) m.set(k, to); if (!m.has(from)) m.set(from, to); };
  for (const mm of main) for (const c of mm.normalized) for (const i of c.intents ?? []) {
    if (i.kind === 'rename-entity') {
      chain(r.entities, i.from, i.to);
      const f = r.fields.get(i.from);
      if (f) { r.fields.delete(i.from); r.fields.set(i.to, f); }
    } else if (i.kind === 'rename-view') chain(r.views, i.from, i.to);
    else if (i.kind === 'move-endpoint') chain(r.endpoints, normalizeRouteText(i.from), normalizeRouteText(i.to));
    else if (i.kind === 'rename-field') {
      const f = r.fields.get(i.entity) ?? new Map<string, string>();
      let found = false;
      for (const [k, v] of f) if (v === i.from) { f.set(k, i.to); found = true; }
      if (!found) f.set(i.from, i.to);
      r.fields.set(i.entity, f);
    } else if (i.kind === 'move-file') chain(r.files, i.from, i.to);
  }
  for (const [a, b] of r.files) r.back.set(b, a);
  return r;
}

/** Retarget an authored change through main's renames (R2). Returns the new change and whether it changed. */
export function retarget(c: Change, rn: RenameMap): { change: Change; changed: boolean } {
  const def = opDef(c.op);
  if (!def?.refs) return { change: c, changed: false };
  const args = clone(c.args);
  const ent = (n: string) => rn.entities.get(n) ?? n;
  for (const k of def.refs.entity ?? []) if (typeof args[k] === 'string') args[k] = ent(args[k] as string);
  const view = (v: string) => { const w = rn.views.get(v) ?? v; const i = w.indexOf('/'); return i > 0 ? `${ent(w.slice(0, i))}${w.slice(i)}` : w; };
  for (const k of def.refs.view ?? []) if (typeof args[k] === 'string') args[k] = view(args[k] as string);
  for (const k of def.refs.endpoint ?? []) if (typeof args[k] === 'string') { const v = normalizeRouteText(args[k] as string); args[k] = rn.endpoints.get(v) ?? args[k]; }
  for (const [ek, fk] of def.refs.field ?? []) {
    const e = args[ek];
    const f = args[fk];
    if (typeof e === 'string' && typeof f === 'string') { const to = rn.fields.get(e)?.get(f); if (to) args[fk] = to; }
  }
  // views named in `in:` lists and symbolic references in inline content follow entity renames
  const sym = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sym);
    if (!isPlainObject(v)) return v;
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === '$entity' && typeof x === 'string') o[k] = ent(x);
      else if (k === '$view' && typeof x === 'string') o[k] = view(x);
      else o[k] = sym(x);
    }
    return o;
  };
  const out = sym(args) as Record<string, unknown>;
  if (Array.isArray(out.in)) out.in = (out.in as string[]).map((v) => view(v));
  const mapAddr = <T extends { file: string; path: string }>(a: T): T => ({ ...a, file: rn.files.get(a.file) ?? a.file });
  const change: Change = { ...c, args: out, ...(c.expect ? { expect: c.expect.map(mapAddr) } : {}), ...(c.skip ? { skip: c.skip.map(mapAddr) } : {}), ...(c.override ? { override: c.override.map(mapAddr) } : {}) };
  if (c.op === 'jsonPatch' || c.op === 'mergePatch') { const f = String(out.file); if (rn.files.has(f)) change.args = { ...out, file: rn.files.get(f) }; }
  return { change, changed: canonicalJson(change) !== canonicalJson(c) };
}

/** New-base element → old-base element (file moves and field renames undone). */
export function unmap(rn: RenameMap, file: string, path: string): { file: string; path: string } {
  const f = rn.back.get(file) ?? file;
  let p = path;
  const ent = classifyModel(file).entity;
  if (ent) {
    const fields = rn.fields.get(ent);
    if (fields) for (const [from, to] of fields) {
      p = p.replace(new RegExp(`(^|/)properties/${to.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|/|\\[)`), `$1properties/${from}`);
      p = p.replace(`required[v:${JSON.stringify(to)}]`, `required[v:${JSON.stringify(from)}]`);
    }
  }
  return { file: f, path: p };
}

// ---------------------------------------------------------------------------------------------------------------

function snapshot(s: TreeState): Map<string, { kind: string; value: unknown }> {
  return new Map([...s.files].map(([k, v]) => [k, { kind: v.kind, value: v.value }]));
}
function restore(s: TreeState, snap: Map<string, { kind: string; value: unknown }>): void {
  s.files.clear();
  for (const [k, v] of snap) s.files.set(k, { kind: v.kind as never, value: v.value });
}
function valueIn(files: Map<string, { kind: string; value: unknown }>, s: TreeState, file: string, path: string): unknown {
  const f = files.get(file);
  if (!f) return undefined;
  return getAt(f.value, ctxOf(s, file), path);
}

export function conflictId(kind: string, change: string, file = '', path = ''): string {
  return `k${sha256(`${kind}\u0000${change}\u0000${file}\u0000${path}`).slice(0, 6)}`;
}

function againstOf(main: MainMigration[], file: string, path: string, rn: RenameMap): { against?: string; ticket?: string } {
  for (const mm of [...main].reverse()) {
    for (const c of mm.normalized) for (const p of c.prims) {
      if ((p.file === file || p.file === rn.back.get(file)) && (under(path, p.path) || under(p.path, path))) return { against: `${mm.seq} ${mm.migration}`, ticket: mm.ticket };
    }
  }
  return {};
}

function endpointsOfFile(s: TreeState, file: string): string[] {
  return [...resolvedEndpointsOf(s).values()].filter((r) => r.closure.has(file)).map((r) => r.key).sort(codePointCompare);
}

export interface ReplayOptions {
  /** the old base state (default: reconstructed from history) */
  oldBase?: TreeState;
  /** the new base state (default: the materialized tree) */
  newBase?: TreeState;
  /** main's migrations since the base (default: read from `migrations/applied/`) */
  main?: MainMigration[];
  newBaseId?: string;
  /** run the rule check for K4 and the breaking check for K5 (default true) */
  rules?: boolean;
}

/**
 * Replay a migration written against `oldBase` on `newBase` (pure: no files written). The returned migration has
 * `base` = the new head, retargeted operations, adjusted values, dropped operations under `rebased:` and conflict
 * blocks on conflicted operations.
 */
export async function replay(m: Migration, oldBase: TreeState, newBase: TreeState, main: MainMigration[], newBaseId: string, manifest: string, opts: { rules?: boolean } = {}): Promise<{ migration: Migration; conflicts: ConflictBlock[]; cases: RebaseResult['cases']; state: TreeState }> {
  const rn = renamesOf(main);
  const so = cloneState(oldBase);
  const sn = cloneState(newBase);
  const out: Change[] = [];
  const conflicts: ConflictBlock[] = [];
  const cases: RebaseResult['cases'] = [];
  const rebased: Rebased[] = [...(m.rebased ?? [])];
  const kinds = new Set<string>();
  const mark = (c: Change, kind: ConflictKind, el: { file?: string; path?: string; base?: unknown; main?: unknown; branch?: unknown; rule?: string; detail?: string }) => {
    const ag = el.file !== undefined ? againstOf(main, el.file, el.path ?? '', rn) : {};
    const block: ConflictBlock = { id: conflictId(kind, c.id, el.file, el.path), kind, ...(el.file !== undefined ? { file: el.file, path: el.path ?? '' } : {}), ...('base' in el ? { base: el.base ?? null } : {}), ...('main' in el ? { main: el.main ?? null } : {}), ...('branch' in el ? { branch: el.branch ?? null } : {}), ...ag, ...(el.file ? { endpoints: endpointsOfFile(sn, el.file) } : {}), ...(el.rule ? { rule: el.rule } : {}), ...(el.detail ? { detail: el.detail } : {}) };
    c.conflict = block;
    conflicts.push(block);
    cases.push({ change: c.id, case: kind });
  };

  for (const [i, orig] of m.changes.entries()) {
    const { conflict: _old, ...plain } = orig;
    const c0: Change = plain;
    const soPre = snapshot(so);
    const ro = await applyChange(so, c0, i);
    const { change: c, changed: retargeted } = retarget(c0, rn);
    if (retargeted) cases.push({ change: c.id, case: 'R2' });
    if (c.op === 'versionEndpoint') cases.push({ change: c.id, case: 'R5' });
    if (c.op === 'jsonPatch' && ro.norm && canonicalJson(ro.norm.args.ops) !== canonicalJson(c0.args.ops)) cases.push({ change: c.id, case: 'R6' });
    // R6: replay JSON Patch with the identity selectors resolved at the old base
    let cx: Change = c.op === 'jsonPatch' && ro.norm ? { ...c, args: { ...c.args, ops: ro.norm.args.ops } } : c;
    const snPre = snapshot(sn);
    let rnw = await applyChange(sn, cx, i);
    // R4 for value-carrying operations: the element both sides changed is merged by the semantic engine and the
    // operation's value rewritten, so that applying it on main gives the merged value
    const va = rnw.norm ? opDef(cx.op)?.valueArg?.(cx.args, sn) : undefined;
    if (va && rnw.norm) {
      const o = unmap(rn, va.file, va.path);
      const b = stripDerived(valueIn(soPre, so, o.file, o.path));
      const x = stripDerived(stateValue(so, o.file, o.path));
      const mv = stripDerived(valueIn(snPre, sn, va.file, va.path));
      if (b !== undefined && x !== undefined && mv !== undefined && !eqv(mv, b) && !eqv(x, b) && !eqv(mv, x) && isPlainObject(b) && isPlainObject(x) && isPlainObject(mv)) {
        const merged = mergeValues(b, mv, x, ctxAt(stateValue(sn, va.file, ''), ctxOf(sn, va.file), va.path));
        if (merged.conflicts.length) {
          restore(sn, snPre);
          mark(cx, 'K1', { file: va.file, path: va.path, base: b, main: mv, branch: x });
          out.push(cx);
          continue;
        }
        const cx2: Change = { ...cx, args: { ...cx.args, [va.arg]: merged.value } };
        restore(sn, snPre);
        const again = await applyChange(sn, cx2, i);
        if (!again.failure) { cx = cx2; rnw = again; cases.push({ change: c.id, case: 'R4', detail: 'merged by the semantic engine' }); rebased.push({ change: c.id, reason: 'merged', detail: `${va.file}#${va.path}` }); }
        else { restore(sn, snPre); rnw = await applyChange(sn, cx, i); }
      }
    }
    if (rnw.failure) {
      const f = rnw.failure;
      const el = f.element ?? { file: '', path: '' };
      if (c.op === 'versionEndpoint' && f.code === 'exists') { mark(cx, 'K3', { file: el.file, path: el.path, detail: f.message }); out.push(cx); continue; }
      if (f.code === 'missing') { mark(cx, 'K2', { file: el.file, path: el.path, branch: ro.norm ? ro.norm.prims.find((p) => p.file === (rn.back.get(el.file) ?? el.file))?.after ?? null : null, main: null, detail: f.message }); out.push(cx); continue; }
      if (f.code === 'exists' && ro.norm) {
        // both sides created or changed the element: R3 when main has exactly the branch's result
        const same = ro.norm.prims.every((p) => { const nf = rn.files.get(p.file) ?? p.file; return eqv(stripDerived(stateValue(sn, nf, p.path)), stripDerived(p.op === 'remove' ? undefined : p.after)); });
        if (same) { rebased.push({ change: c.id, reason: 'already-applied', ...againstOf(main, el.file, el.path, rn).against ? { against: againstOf(main, el.file, el.path, rn).against } : {} }); cases.push({ change: c.id, case: 'R3' }); continue; }
        mark(cx, 'K1', { file: el.file, path: el.path, base: stripDerived(valueIn(soPre, so, rn.back.get(el.file) ?? el.file, el.path)) ?? null, main: stripDerived(stateValue(sn, el.file, el.path)), branch: ro.norm.prims.find((p) => p.file === (rn.back.get(el.file) ?? el.file))?.after ?? null, detail: f.message });
        out.push(cx);
        continue;
      }
      mark(cx, f.code === 'unsafe' ? 'K4' : 'K1', { file: el.file, path: el.path, detail: f.message, ...(f.current !== undefined ? { main: f.current } : {}), ...(f.expected !== undefined ? { branch: f.expected } : {}) });
      out.push(cx);
      continue;
    }
    // element-level three-way classification of every primitive
    const prims = rnw.norm!.prims;
    if (!prims.length && ro.norm?.prims.length) {
      // no effect on the new base, an effect on the old one: main made the same change (R3)
      restore(sn, snPre);
      const p0 = ro.norm.prims[0]!;
      const a = againstOf(main, rn.files.get(p0.file) ?? p0.file, p0.path, rn);
      rebased.push({ change: c.id, reason: 'already-applied', ...(a.against ? { against: a.against } : {}) });
      cases.push({ change: c.id, case: 'R3' });
      continue;
    }
    const drop: Prim[] = [];
    const keepMain: Prim[] = [];
    const adjust: { prim: Prim; value: unknown }[] = [];
    let conflict: { kind: ConflictKind; file: string; path: string; base: unknown; main: unknown; branch: unknown } | undefined;
    for (const p of prims) {
      const o = unmap(rn, p.file, p.path);
      const b = stripDerived(valueIn(soPre, so, o.file, o.path));
      const x = stripDerived(stateValue(so, o.file, o.path));
      const mv = stripDerived(p.op === 'add' ? undefined : p.before);
      const r = stripDerived(p.op === 'remove' ? undefined : p.after);
      if (eqv(mv, b) || (mv === undefined && b === undefined)) continue; // R1: main did not touch the element
      if (eqv(x, b)) {
        // the branch did not change this element: an intent (rename, move, version, fork) applies to main's content
        // too; any other operation must not overwrite main's change (lost update, P3)
        if (!INTENT_OPS.has(cx.op) && !eqv(r, mv)) keepMain.push(p);
        continue;
      }
      if (eqv(mv, x)) { drop.push(p); continue; } // R3 for this element
      if (cx.expect?.some((e) => e.file === p.file && e.path === p.path && eqv(stripDerived(e.value), mv))) continue; // resolved: take branch
      if (mv === undefined || x === undefined) { conflict ??= { kind: 'K2', file: p.file, path: p.path, base: b, main: mv, branch: x }; continue; }
      const merged = mergeValues(b, mv, x, ctxAt(sn.files.get(p.file)?.value, ctxOf(sn, p.file), p.path));
      if (merged.conflicts.length) { conflict ??= { kind: 'K1', file: p.file, path: p.path, base: b, main: mv, branch: x }; continue; }
      if (!eqv(merged.value, r)) adjust.push({ prim: p, value: merged.value });
    }
    if (conflict) {
      restore(sn, snPre);
      mark(cx, conflict.kind, conflict);
      out.push(cx);
      continue;
    }
    let mainTouched = false;
    for (const p of prims) { const o = unmap(rn, p.file, p.path); if (canonicalJson(stripDerived(soPre.get(o.file)?.value ?? null)) !== canonicalJson(stripDerived(snPre.get(p.file)?.value ?? null))) mainTouched = true; }
    drop.push(...keepMain);
    if (drop.length === prims.length && prims.length && !keepMain.length) {
      restore(sn, snPre);
      const a = againstOf(main, prims[0]!.file, prims[0]!.path, rn);
      rebased.push({ change: c.id, reason: 'already-applied', ...(a.against ? { against: a.against } : {}) });
      cases.push({ change: c.id, case: 'R3' });
      continue;
    }
    let final: Change = cx;
    if (drop.length || adjust.length) {
      final = clone(cx);
      if (drop.length) final.skip = [...(final.skip ?? []), ...drop.map((p) => ({ file: p.file, path: p.path }))];
      for (const a of adjust) {
        const va = opDef(final.op)?.valueArg?.(final.args, sn);
        if (va && va.file === a.prim.file && va.path === a.prim.path) final.args = { ...final.args, [va.arg]: a.value };
        else final.override = [...(final.override ?? []), { file: a.prim.file, path: a.prim.path, value: a.value }];
      }
      restore(sn, snPre);
      const again = await applyChange(sn, final, i);
      if (again.failure) { restore(sn, snPre); mark(cx, 'K1', { file: adjust[0]?.prim.file ?? drop[0]!.file, path: adjust[0]?.prim.path ?? drop[0]!.path, detail: again.failure.message }); out.push(cx); continue; }
      if (adjust.length) { cases.push({ change: c.id, case: 'R4' }); rebased.push({ change: c.id, reason: 'merged', detail: adjust.map((a) => `${a.prim.file}#${a.prim.path}`).join(', ') }); }
      if (keepMain.length) { cases.push({ change: c.id, case: 'R4', detail: 'main value kept for elements the branch did not change' }); rebased.push({ change: c.id, reason: 'merged', detail: keepMain.map((p) => `${p.file}#${p.path}`).join(', ') }); }
      if (drop.length > keepMain.length) cases.push({ change: c.id, case: 'R3', detail: 'partly applied on main' });
    } else if (mainTouched) cases.push({ change: c.id, case: 'R4' });
    else cases.push({ change: c.id, case: 'R1' });
    if (retargeted) rebased.push({ change: c.id, reason: 'retargeted' });
    kinds.add(final.op);
    out.push(final);
  }

  // K4 and K5 on the replayed result (only when nothing else conflicts)
  if (!conflicts.length && opts.rules !== false) {
    const branchOnly = so;
    const [onMain, onBranch] = await Promise.all([newBlockingFindings(newBase, sn, manifest), newBlockingFindings(oldBase, branchOnly, manifest)]);
    const branchRules = new Set(onBranch.map((f) => `${f.rule}\u0000${f.location.file ?? ''}`));
    const both = onMain.filter((f) => !branchRules.has(`${f.rule}\u0000${f.location.file ?? ''}`));
    if (both.length) {
      const f0 = both[0]!;
      const rel = (f0.location.file ?? '').replace(/^[^/]+\//, '');
      const target = out.find((c) => !c.conflict && c.id === lastTouching(m, rel, out)) ?? out[out.length - 1];
      if (target) mark(target, 'K4', { file: rel, path: '', rule: f0.rule, detail: f0.message.text });
    }
    const added = [...resolvedEndpointsOf(newBase).keys()].filter((k) => !resolvedEndpointsOf(oldBase).has(k));
    if (added.length && !conflicts.length) {
      const br = (await breakingEndpoints(newBase, sn)).filter((e) => added.includes(e.key) && !e.removalAllowed);
      for (const e of br) {
        const file = resolvedEndpointsOf(sn).get(e.key)?.file ?? '';
        const target = out[out.length - 1];
        if (target && !target.conflict) mark(target, 'K5', { file, path: '', detail: `breaking for ${e.key}`, rule: 'MI-006' });
      }
    }
  }
  void kinds;
  const migration: Migration = { ...m, base: newBaseId, changes: out, ...(rebased.length ? { rebased: dedupeRebased(rebased) } : {}) };
  delete migration.applied; delete migration.normalized; delete migration.derived;
  return { migration, conflicts, cases, state: sn };
}

function lastTouching(m: Migration, file: string, out: Change[]): string | undefined {
  void m;
  return [...out].reverse().find((c) => JSON.stringify(c.args).includes(file.split('/').slice(-1)[0]!.replace('.yaml', '')))?.id;
}

function dedupeRebased(r: Rebased[]): Rebased[] {
  const seen = new Set<string>();
  return r.filter((x) => { const k = canonicalJson(x); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** Main's migrations applied after `base` (with their normalized changes and intents). */
export function mainSince(ws: Workspace, base: string): MainMigration[] {
  return entriesAfter(ws, base).map((e) => { const m = readApplied(ws, e.seq)!; return { seq: e.seq, migration: e.migration, ticket: e.ticket, normalized: m.normalized ?? [] }; });
}

/**
 * `aspec migrate rebase [--auto-only]`: realign the pending migration with `main` (after `git rebase origin/main`, the
 * branch's tree, applied migrations and changelog are main's).
 */
export async function rebaseMigration(ws: Workspace, opts: ReplayOptions & { path?: string; autoOnly?: boolean; write?: boolean } = {}): Promise<RebaseResult> {
  const p = readPending(ws, opts.path);
  if (!p) throw new Error('no pending migration');
  const head = opts.newBaseId ?? lastSeq(ws);
  const m = p.migration;
  if (m.base === head && !opts.oldBase) {
    return { migration: m, aligned: true, conflicts: m.changes.filter((c) => c.conflict).map((c) => c.conflict!), cases: [], written: false, state: opts.newBase ?? await loadState(ws) };
  }
  const newBase = opts.newBase ?? await loadState(ws);
  let oldBase = opts.oldBase;
  let via: RebaseResult['oldBaseVia'] = 'given';
  if (!oldBase) {
    const r = await baseState(ws, m.base, { current: newBase });
    if (!r.state) throw new Error(`old base ${m.base} cannot be reconstructed: ${r.error}`);
    oldBase = r.state;
    via = r.via;
  }
  const main = opts.main ?? mainSince(ws, m.base);
  const r = await replay(m, oldBase, newBase, main, head, manifestText(ws), { rules: opts.rules !== false });
  const write = opts.write !== false && (!opts.autoOnly || !r.conflicts.length);
  if (write) ws.writeAll(new Map([[p.path, serializeMigration(r.migration)]]), 'migrate rebase');
  return { migration: r.migration, aligned: !r.conflicts.length, conflicts: r.conflicts, cases: r.cases, written: write, oldBaseVia: via, state: r.state };
}

// ---------------------------------------------------------------------------------------------------------------
// conflicts and resolution (§7.4)

export interface ConflictView extends ConflictBlock { change: string; op: string; next: string[] }

/** `aspec migrate conflicts`: every conflict with the next commands. */
export function listConflicts(m: Migration): ConflictView[] {
  return m.changes.filter((c) => c.conflict).map((c) => {
    const k = c.conflict!;
    const next = [`aspec migrate resolve ${k.id} --take main`, `aspec migrate resolve ${k.id} --take branch`, `aspec migrate resolve ${k.id} --value-file <file>`];
    if (k.kind === 'K3') next.push(`aspec migrate resolve ${k.id} --retarget`);
    if (k.kind === 'K5') next.push(`aspec migrate resolve ${k.id} --version`);
    return { ...k, change: c.id, op: c.op, next };
  });
}

export type ResolveChoice = { take: 'main' | 'branch' } | { value: unknown } | { retarget: true } | { version: string };

/** Apply one resolution to a migration (pure). */
export function resolveIn(m: Migration, conflictIdArg: string, choice: ResolveChoice, s?: TreeState): Migration {
  const out = clone(m);
  const i = out.changes.findIndex((c) => c.conflict?.id === conflictIdArg);
  if (i < 0) throw new Error(`unknown conflict ${conflictIdArg}`);
  const c = out.changes[i]!;
  const k = c.conflict!;
  delete c.conflict;
  let choiceName: Resolution['choice'];
  const el = k.file !== undefined ? { file: k.file, path: k.path ?? '' } : undefined;
  if ('take' in choice && choice.take === 'main') {
    choiceName = 'main';
    if (!el || el.path === '' || k.kind === 'K2' || k.kind === 'K3' || k.kind === 'K4' || k.kind === 'K5') out.changes.splice(i, 1);
    else c.skip = [...(c.skip ?? []), el];
  } else if ('take' in choice) {
    choiceName = 'branch';
    if (el && k.main !== undefined && k.main !== null) c.expect = [...(c.expect ?? []).filter((e) => !(e.file === el.file && e.path === el.path)), { ...el, value: clone(k.main) }];
  } else if ('value' in choice) {
    choiceName = 'value';
    if (!el) throw new Error('the conflict has no element for a value');
    const va = s ? opDef(c.op)?.valueArg?.(c.args, s) : undefined;
    if (va && va.file === el.file && va.path === el.path) c.args = { ...c.args, [va.arg]: clone(choice.value) };
    else c.override = [...(c.override ?? []).filter((o) => !(o.file === el.file && o.path === el.path)), { ...el, value: clone(choice.value) }];
    if (k.main !== undefined && k.main !== null) c.expect = [...(c.expect ?? []).filter((e) => !(e.file === el.file && e.path === el.path)), { ...el, value: clone(k.main) }];
  } else if ('retarget' in choice) {
    choiceName = 'retarget';
    if (k.kind !== 'K3') throw new Error('--retarget applies to K3 conflicts');
    out.changes.splice(i, 1);
  } else {
    choiceName = 'version';
    const ids = new Set(out.changes.map((x) => x.id));
    let n = out.changes.length + 1;
    while (ids.has(`c${n}`)) n++;
    out.changes.splice(i, 0, { id: `c${n}`, op: 'versionEndpoint', args: { endpoint: choice.version } });
  }
  out.resolutions = [...(out.resolutions ?? []), { change: c.id, conflict: k.id, choice: choiceName, ...(k.against ? { against: k.against } : {}) }];
  return out;
}

/** Resolutions written into `conflict:` blocks by hand (`take:` or `value:`), applied. */
export function resolveFromBlocks(m: Migration): { migration: Migration; resolved: string[] } {
  let out = m;
  const resolved: string[] = [];
  for (const c of m.changes) {
    const k = c.conflict;
    if (!k) continue;
    if (k.take === 'main' || k.take === 'branch') { out = resolveIn(out, k.id, { take: k.take }); resolved.push(k.id); }
    else if (k.value !== undefined) { out = resolveIn(out, k.id, { value: k.value }); resolved.push(k.id); }
  }
  return { migration: out, resolved };
}

/** `aspec migrate resolve <id> …` on the pending migration file. */
export async function resolveConflict(ws: Workspace, id: string, choice: ResolveChoice | 'from-blocks', opts: { path?: string } = {}): Promise<Migration> {
  const p = readPending(ws, opts.path);
  if (!p) throw new Error('no pending migration');
  let m: Migration;
  const base = await loadState(ws);
  if (choice === 'from-blocks') m = resolveFromBlocks(p.migration).migration;
  else m = resolveIn(p.migration, id, choice, base);
  // --take main narrows an operation with skip:; an operation narrowed to nothing is dropped
  const tookMain = new Set((m.resolutions ?? []).filter((x) => x.choice === 'main').map((x) => x.change));
  if (tookMain.size) {
    const r = await compile(base, m.changes.filter((c) => !c.conflict), { stopOnError: false });
    const drop = r.noEffect.filter((id) => tookMain.has(id));
    if (drop.length) m = { ...m, changes: m.changes.filter((c) => !drop.includes(c.id)) };
  }
  ws.writeAll(new Map([[p.path, serializeMigration(m)]]), 'migrate resolve');
  return m;
}

export { parseMigration, seqString, compile, applyChangePrims, entitiesOf, isPlainObject, type Intent };
