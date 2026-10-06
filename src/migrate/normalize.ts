/**
 * Normalization (Migrations design §4, §6.2 step 1): every authored change, whatever its format, becomes primitive
 * changes on tree files by identity, computed on the state the change applies to. The result state is always the
 * replay of those primitives, so a later replay from the normalized form gives the same bytes.
 */
import { clone, codePointCompare, isPlainObject } from '../util/canon.ts';
import type { Prim, TreeState } from '../change/state.ts';
import { cloneState, kindOfPath } from '../change/state.ts';
import { rootContextForKind } from '../oas/context.ts';
import { orderValue } from '../normalize/order.ts';
import type { Change, Intent, NormChange } from './types.ts';
import { diffPrims, eqv, getAt, under } from './idpath.ts';
import { applyChangePrims, ctxOf, stateValue } from './model.ts';
import { OpError, opDef, type OpCtx, type OpErrorCode } from './ops/index.ts';
import { toSelectorPointer, applyJsonPatch, type PatchOp } from './ops/lowlevel.ts';

export const GENERIC_KEYS = ['id', 'expect', 'skip', 'override', 'conflict'];

export interface ChangeFailure {
  change: string;
  index: number;
  code: OpErrorCode | 'unknown-op' | 'args' | 'expect' | 'replay';
  message: string;
  element?: { file: string; path: string };
  current?: unknown;
  expected?: unknown;
}

export interface CompileResult {
  state: TreeState;
  changes: NormChange[];
  failures: ChangeFailure[];
  /** changes that had no effect at their base (MI-014) */
  noEffect: string[];
}

/** Context with rollback: the first write of a file remembers its value. */
function trackedCtx(s: TreeState): OpCtx & { orig: Map<string, unknown>; rollback(): void } {
  const touched = new Set<string>();
  const intents: Intent[] = [];
  const orig = new Map<string, unknown>();
  const remember = (file: string) => { if (!orig.has(file)) orig.set(file, s.files.get(file)?.value); };
  return {
    s, intents, touched, orig,
    get: (file) => clone(s.files.get(file)?.value),
    has: (file) => s.files.has(file),
    put: (file, value) => { remember(file); touched.add(file); s.files.set(file, { kind: s.files.get(file)?.kind ?? kindOfPath(s, file), value }); },
    del: (file) => { remember(file); touched.add(file); s.files.delete(file); },
    rollback() {
      for (const [file, v] of orig) {
        if (v === undefined) s.files.delete(file);
        else s.files.set(file, { kind: kindOfPath(s, file), value: v });
      }
    },
  };
}

/** Argument check against the catalogue (MI-001). */
export function checkArgs(c: Change): string | undefined {
  const def = opDef(c.op);
  if (!def) return `unknown operation ${c.op}`;
  for (const k of def.required) if (c.args[k] === undefined) return `missing argument ${k}`;
  const allowed = new Set([...def.required, ...(def.optional ?? [])]);
  for (const k of Object.keys(c.args)) if (!allowed.has(k)) return `unknown argument ${k}`;
  return undefined;
}

/** Rewrite positional array segments of JSON Patch paths into identity selectors, op by op (R6). */
export function selectorizePatch(doc: unknown, rootCtx: string, ops: PatchOp[]): PatchOp[] {
  const out: PatchOp[] = [];
  let cur = doc;
  for (const op of ops) {
    const sel = { ...op, path: toSelectorPointer(cur, rootCtx, op.path), ...(op.from !== undefined ? { from: toSelectorPointer(cur, rootCtx, op.from) } : {}) };
    // an add into a keyed array at a position stays positional only when the element is new (no selector yet)
    out.push(sel);
    try { cur = applyJsonPatch(cur, rootCtx, [op]).doc; } catch { /* reported by the apply */ }
  }
  return out;
}

/**
 * Apply one change to `s` (mutated). Returns its normalized form, or a failure (the state is then unchanged).
 */
export async function applyChange(s: TreeState, c: Change, index: number): Promise<{ norm?: NormChange; failure?: ChangeFailure }> {
  const def = opDef(c.op);
  if (!def) return { failure: { change: c.id, index, code: 'unknown-op', message: `unknown operation ${c.op}` } };
  const bad = checkArgs(c);
  if (bad) return { failure: { change: c.id, index, code: 'args', message: bad } };
  for (const e of c.expect ?? []) {
    const cur = stateValue(s, e.file, e.path);
    if (!eqv(cur, e.value)) return { failure: { change: c.id, index, code: 'expect', message: 'an expect precondition does not hold', element: { file: e.file, path: e.path }, current: cur, expected: e.value } };
  }
  const ctx = trackedCtx(s);
  let args = clone(c.args);
  if (c.op === 'jsonPatch' && typeof args.file === 'string' && Array.isArray(args.ops)) {
    args = { ...args, ops: selectorizePatch(s.files.get(args.file)?.value, ctxOf(s, args.file), args.ops as PatchOp[]) };
  }
  try {
    await def.apply(ctx, clone(args));
  } catch (e) {
    ctx.rollback();
    if (e instanceof OpError) return { failure: { change: c.id, index, code: e.code, message: e.message, ...(e.element ? { element: e.element } : {}), ...(e.detail ? { current: e.detail.current, expected: e.detail.expected } : {}) } };
    return { failure: { change: c.id, index, code: 'invalid', message: (e as Error).message } };
  }
  // primitives: the difference of every touched file (new values in canonical order)
  for (const file of ctx.touched) { const f = s.files.get(file); if (f) f.value = orderValue(f.value, rootContextForKind(f.kind)); }
  let prims: Prim[] = [];
  for (const file of [...ctx.touched].sort(codePointCompare)) {
    const before = ctx.orig.has(file) ? ctx.orig.get(file) : undefined;
    const after = s.files.get(file)?.value;
    if (before === undefined && after === undefined) continue;
    if (before === undefined) prims.push({ file, path: '', op: 'add', after: clone(after) });
    else if (after === undefined) prims.push({ file, path: '', op: 'remove', before: clone(before) });
    else prims.push(...diffPrims(file, before, after, rootContextForKind(s.files.get(file)!.kind)));
  }
  if (c.skip?.length) prims = prims.filter((p) => !c.skip!.some((k) => k.file === p.file && under(p.path, k.path)));
  for (const o of c.override ?? []) {
    const hit = prims.find((p) => p.file === o.file && p.path === o.path);
    if (hit) { if (o.value === undefined || o.value === null) { hit.op = 'remove'; delete hit.after; } else { hit.after = clone(o.value); if (hit.op === 'remove') hit.op = 'replace'; } }
    else {
      const before = ctx.orig.has(o.file) ? getAt(ctx.orig.get(o.file), ctxOf(s, o.file), o.path) : stateValue(s, o.file, o.path);
      prims.push(before === undefined ? { file: o.file, path: o.path, op: 'add', after: clone(o.value) } : { file: o.file, path: o.path, op: 'replace', before: clone(before), after: clone(o.value) });
    }
  }
  // the state is the replay of the primitives
  for (const o of c.override ?? []) if (!ctx.orig.has(o.file)) ctx.orig.set(o.file, s.files.get(o.file)?.value);
  ctx.rollback();
  const fails = applyChangePrims(s, prims, { check: true });
  if (fails.length) {
    ctx.rollback();
    return { failure: { change: c.id, index, code: 'replay', message: `primitive replay failed: ${fails[0]!.reason}`, element: { file: fails[0]!.prim.file, path: fails[0]!.prim.path } } };
  }
  const norm: NormChange = { id: c.id, op: c.op, args, prims };
  if (ctx.intents.length) norm.intents = ctx.intents;
  return { norm };
}

/** Normalize and apply a list of changes in order on a copy of `base`. */
export async function compile(base: TreeState, changes: Change[], opts: { stopOnError?: boolean; copy?: boolean } = {}): Promise<CompileResult> {
  const s = opts.copy === false ? base : cloneState(base);
  const out: CompileResult = { state: s, changes: [], failures: [], noEffect: [] };
  for (const [i, c] of changes.entries()) {
    const r = await applyChange(s, c, i);
    if (r.failure) { out.failures.push(r.failure); if (opts.stopOnError !== false) break; continue; }
    out.changes.push(r.norm!);
    if (!r.norm!.prims.length) out.noEffect.push(c.id);
  }
  return out;
}

/** Replay normalized changes (verify, reconstruction): primitives only, preconditions checked. */
export function replayNormalized(s: TreeState, changes: NormChange[]): { ok: boolean; failed?: string } {
  for (const c of changes) {
    const f = applyChangePrims(s, c.prims, { check: true });
    if (f.length) return { ok: false, failed: c.id };
  }
  return { ok: true };
}

/** Files and identity paths each change touched (findings → change IDs, reach). */
export function provenance(changes: NormChange[]): Map<string, { change: string; path: string }[]> {
  const m = new Map<string, { change: string; path: string }[]>();
  for (const c of changes) for (const p of c.prims) { const l = m.get(p.file) ?? []; l.push({ change: c.id, path: p.path }); m.set(p.file, l); }
  return m;
}

export function isRecord(v: unknown): v is Record<string, unknown> { return isPlainObject(v); }
