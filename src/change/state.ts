/**
 * Change-model core (EMD §13.5, Migrations design §4): a tree as a map of tree-relative paths to parsed values, primitive
 * changes addressed by element identity (the identity paths of the merge engine, DD §6.2.3), a two-way diff of states,
 * and an apply with preconditions. Shared by the delta and rebase of tree edits (E-57, E-58) and by migrations (E-63+).
 */
import { canonicalJson, clone, codePointCompare, isPlainObject } from '../util/canon.ts';
import { rootContextForKind } from '../oas/context.ts';
import { serializeValue } from '../yaml/serialize.ts';
import { classifyFor, loadTree, type Tree, type TreeFileKind } from '../layout/tree.ts';
import { MemoryStore, type FileStore } from '../store/store.ts';
import { diffValues, type ValueChange } from '../merge/diff.ts';
import { childDesc, elemDesc, elementIds, getByIdPath, kindOf, rootDesc, splitIdPath, type Desc } from '../merge/model.ts';
import type { Manifest } from '../layout/manifest.ts';

export interface StateFile { kind: TreeFileKind; value: unknown }

/** A tree as values: tree-relative path → kind and parsed value. Link-comment headers are not part of the state. */
export interface TreeState { root: string; manifest: Manifest; files: Map<string, StateFile> }

/** Files that carry API content (manifest, templates, sync records and unknown files are not part of a state). */
const STATE_KINDS = (k: TreeFileKind) => k !== 'unknown' && k !== 'template-file' && k !== 'sync-record' && k !== 'manifest';

export function stateFromTree(tree: Tree): TreeState {
  const files = new Map<string, StateFile>();
  for (const f of tree.files.values()) if (STATE_KINDS(f.kind) && f.value !== undefined) files.set(f.rel, { kind: f.kind, value: f.value });
  return { root: tree.root, manifest: tree.manifest, files };
}

export async function stateFromStore(store: FileStore, opts: { manifestPath?: string } = {}): Promise<{ state: TreeState; tree: Tree }> {
  const tree = await loadTree(store, opts.manifestPath ? { manifestPath: opts.manifestPath } : {});
  return { state: stateFromTree(tree), tree };
}

export function cloneState(s: TreeState): TreeState {
  return { root: s.root, manifest: s.manifest, files: new Map([...s.files].map(([k, v]) => [k, { kind: v.kind, value: clone(v.value) }])) };
}

/** Kind of a tree-relative path under the state's manifest (used when a change adds a file). */
export function kindOfPath(s: TreeState, rel: string): TreeFileKind {
  return classifyFor(rel, s.manifest.layout).kind;
}

export function repoPathOf(s: TreeState, rel: string): string { return s.root ? `${s.root}/${rel}` : rel; }

/** Canonical file texts of a state, keyed by repository path (for a `MemoryStore` or writing to disk). */
export function stateToFiles(s: TreeState, manifestText?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (manifestText !== undefined) out['aspec.yaml'] = manifestText;
  for (const [rel, f] of [...s.files].sort((a, b) => codePointCompare(a[0], b[0]))) out[repoPathOf(s, rel)] = serializeValue(f.value, rootContextForKind(f.kind), {});
  return out;
}

/** Load a state back into a `Tree` (for check, bundle and review on a state). */
export async function treeOfState(s: TreeState, manifestText: string): Promise<Tree> {
  return loadTree(new MemoryStore(stateToFiles(s, manifestText)));
}

/** Digest of a state: canonical JSON of every file value, in path order. */
export function stateDigest(s: TreeState): string {
  return canonicalJson([...s.files].sort((a, b) => codePointCompare(a[0], b[0])).map(([k, v]) => [k, v.value]));
}

// ---------------------------------------------------------------------------------------------------------------
// primitive changes

/**
 * One primitive change. `path` is an identity path inside the file (`''` = the whole file). `before` is the value at the
 * base (the precondition); `after` the new value. `add` and `remove` at `''` create or delete files.
 */
export interface Prim {
  file: string;
  path: string;
  op: 'add' | 'remove' | 'replace';
  before?: unknown;
  after?: unknown;
}

export function primKey(p: Prim): string { return `${p.file}\u0000${p.path}`; }

/** Two-way diff of states as primitive changes, file by file, in path order. */
export function diffStates(a: TreeState, b: TreeState): Prim[] {
  const out: Prim[] = [];
  const paths = [...new Set([...a.files.keys(), ...b.files.keys()])].sort(codePointCompare);
  for (const file of paths) {
    const fa = a.files.get(file);
    const fb = b.files.get(file);
    if (!fa) { out.push({ file, path: '', op: 'add', after: clone(fb!.value) }); continue; }
    if (!fb) { out.push({ file, path: '', op: 'remove', before: clone(fa.value) }); continue; }
    const ctx = rootContextForKind(fb.kind);
    if (fa.kind !== fb.kind) { out.push({ file, path: '', op: 'replace', before: clone(fa.value), after: clone(fb.value) }); continue; }
    out.push(...valueChangesToPrims(file, fa.value, fb.value, ctx, diffValues(fa.value, fb.value, ctx)));
  }
  return out;
}

/** Convert merge-engine value changes to primitives; paired edits and reorders become replaces of the whole node. */
export function valueChangesToPrims(file: string, before: unknown, after: unknown, ctx: string, changes: ValueChange[]): Prim[] {
  const out: Prim[] = [];
  const covered: string[] = [];
  const under = (p: string) => covered.some((c) => p === c || p.startsWith(c + '/') || p.startsWith(c + '['));
  for (const c of changes) {
    if (under(c.identityPath)) continue;
    if (c.action === 'add') out.push({ file, path: c.identityPath, op: 'add', after: clone(c.after) });
    else if (c.action === 'remove') out.push({ file, path: c.identityPath, op: 'remove', before: clone(c.before) });
    else if (c.action === 'replace') out.push({ file, path: c.identityPath, op: 'replace', before: clone(c.before), after: clone(c.after) });
    else if (c.action === 'paired') {
      // element whose identity changed (e.g. a renamed parameter): replace the base element by the new one
      out.push({ file, path: c.identityPath, op: 'replace', before: clone(c.before), after: clone(c.after) });
      covered.push(c.identityPath);
    } else if (c.action === 'reorder') {
      out.push({ file, path: c.identityPath, op: 'replace', before: clone(getByIdPath(before, ctx, c.identityPath)), after: clone(getByIdPath(after, ctx, c.identityPath)) });
      covered.push(c.identityPath);
    }
  }
  return out;
}

export interface ApplyFailure { prim: Prim; reason: 'missing-file' | 'file-exists' | 'precondition' | 'missing-parent' | 'not-addressable'; current?: unknown }

/**
 * Apply primitives to a state (mutates and returns it). With `check: true` (default) every change's `before` must equal
 * the current value (and an `add` must find nothing there); failing changes are skipped and reported.
 */
export function applyPrims(s: TreeState, prims: Prim[], opts: { check?: boolean } = {}): { state: TreeState; failures: ApplyFailure[] } {
  const check = opts.check !== false;
  const failures: ApplyFailure[] = [];
  for (const p of prims) {
    const f = s.files.get(p.file);
    if (p.path === '') {
      if (p.op === 'add') {
        if (f && check) { failures.push({ prim: p, reason: 'file-exists', current: f.value }); continue; }
        s.files.set(p.file, { kind: kindOfPath(s, p.file), value: clone(p.after) });
      } else if (p.op === 'remove') {
        if (!f) { failures.push({ prim: p, reason: 'missing-file' }); continue; }
        if (check && canonicalJson(f.value) !== canonicalJson(p.before)) { failures.push({ prim: p, reason: 'precondition', current: f.value }); continue; }
        s.files.delete(p.file);
      } else {
        if (!f) { failures.push({ prim: p, reason: 'missing-file' }); continue; }
        if (check && canonicalJson(f.value) !== canonicalJson(p.before)) { failures.push({ prim: p, reason: 'precondition', current: f.value }); continue; }
        s.files.set(p.file, { kind: kindOfPath(s, p.file), value: clone(p.after) });
      }
      continue;
    }
    if (!f) { failures.push({ prim: p, reason: 'missing-file' }); continue; }
    const ctx = rootContextForKind(f.kind);
    const cur = getByIdPath(f.value, ctx, p.path);
    if (check) {
      if (p.op === 'add' && cur !== undefined) { failures.push({ prim: p, reason: 'precondition', current: cur }); continue; }
      if (p.op !== 'add' && canonicalJson(cur) !== canonicalJson(p.before)) { failures.push({ prim: p, reason: 'precondition', current: cur }); continue; }
    }
    const r = setByIdPath(f.value, ctx, p.path, p.op === 'remove' ? undefined : clone(p.after));
    if (!r.ok) { failures.push({ prim: p, reason: r.reason }); continue; }
    f.value = r.value;
  }
  return { state: s, failures };
}

/**
 * Set (or with `value === undefined` remove) the node at an identity path. Map keys are created as needed only for the
 * last step; array elements are found by identity and appended when absent (canonical order is restored on serialize).
 */
export function setByIdPath(root: unknown, rootCtx: string, path: string, value: unknown): { ok: true; value: unknown } | { ok: false; reason: 'missing-parent' | 'not-addressable' } {
  const steps = splitIdPath(path);
  if (steps.length === 0) return { ok: true, value };
  const top = clone(root);
  let cur: unknown = top;
  let d: Desc = rootDesc(rootCtx);
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const last = i === steps.length - 1;
    const { ctx } = kindOf(d, cur);
    if ('key' in step) {
      if (!isPlainObject(cur)) return { ok: false, reason: 'not-addressable' };
      if (last) {
        if (value === undefined) delete cur[step.key];
        else cur[step.key] = value;
        return { ok: true, value: top };
      }
      if (cur[step.key] === undefined) return { ok: false, reason: 'missing-parent' };
      d = childDesc(ctx, step.key);
      cur = cur[step.key];
    } else {
      if (!Array.isArray(cur)) return { ok: false, reason: 'not-addressable' };
      const ids = elementIds(ctx, d.key, cur);
      const idx = ids.indexOf(step.id);
      if (last) {
        if (value === undefined) { if (idx >= 0) cur.splice(idx, 1); }
        else if (idx >= 0) cur[idx] = value;
        else cur.push(value);
        return { ok: true, value: top };
      }
      if (idx < 0) return { ok: false, reason: 'missing-parent' };
      d = elemDesc(ctx);
      cur = cur[idx];
    }
  }
  return { ok: true, value: top };
}

/** Value at an identity path of a state file. */
export function valueAt(s: TreeState, file: string, path: string): unknown {
  const f = s.files.get(file);
  if (!f) return undefined;
  return path === '' ? f.value : getByIdPath(f.value, rootContextForKind(f.kind), path);
}
