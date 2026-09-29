/**
 * Sync three-way merge (HLD §3.3 "Merge", "Removals", DD §6.13.9; M-62). Track D3.
 *
 * File pairing comes from the match (`B` → `O`) and the pin result (`T` path → providing `O`/`B` file). Each triple is
 * merged by the engine of §6.14 with labels `current` = tree and `incoming` = upstream, then the sync precedence is
 * applied: a clash where the tree's change is documentation-only (text node, `examples`/`example`, example file,
 * comment) is decided for `incoming` and recorded as MG-011; every other clash is SP-002 wrapping the MG record.
 */
import { codePointCompare, deepEqual } from '../../util/canon.ts';
import { classify } from '../../layout/tree.ts';
import { conflictId, conflictKey, mergeFile, validTakesFor, type Decision } from '../../merge/engine.ts';
import { readSide } from '../../merge/model.ts';
import { rootContextForKind } from '../../oas/context.ts';
import type { Conflict, MergeEvent, Take } from '../../merge/types.ts';
import { opFolderOf, type Side } from './side.ts';
import type { PinResult } from './pin.ts';
import type { SideMatch } from './match.ts';

export interface Triple { path: string; base?: string; current?: string; incoming?: string; oPath?: string; bPath?: string }

export interface SyncConflict {
  id: string;
  rule: 'SP-002' | 'SP-005';
  mg?: string;
  file: string;
  identityPath: string;
  state: 'open' | 'resolved';
  validTakes: Take[];
  values?: Partial<Record<'base' | 'current' | 'incoming', unknown>>;
  groupId?: string;
  lines?: { start: number; end: number };
  detail?: string;
  resolution?: Record<string, unknown>;
  /** files decided together with this conflict (operation removed upstream: the unchanged files of its folder) */
  related?: string[];
}

export interface FileSides { kind: string; base?: string; current?: string; incoming?: string; docTakes: string[] }

export interface MergeOutput {
  /** result path → text, or null to delete */
  writes: Map<string, string | null>;
  conflicts: SyncConflict[];
  /** MG-011 records: upstream overrode a documentation edit, plus the engine's automatic decisions */
  events: MergeEvent[];
  /** per conflicted file: the three inputs (for merge resolve and restart) */
  sides: Map<string, FileSides>;
  created: string[]; updated: string[]; removed: string[]; renamed: { from: string; to: string }[]; unchanged: number;
}

const kindOf = (root: string, p: string) => classify(root ? p.slice(root.length + 1) : p, 'templates').kind;

/** Same file content (canonical value and links). */
export function sameFile(root: string, a: string | undefined, b: string | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  void root;
  const sa = readSide(a, 'Opaque');
  const sb = readSide(b, 'Opaque');
  return sa.ok && sb.ok && deepEqual(sa.value, sb.value) && deepEqual(sa.header.links.map((l) => [l.kind, l.target]).sort(), sb.header.links.map((l) => [l.kind, l.target]).sort());
}

const DOC_PATH = /(^|\/)(examples?|x-apispectree-examples)(\[|\/|$)/;

/** Documentation-only clash (tree side): text node, comment/header, examples, example file. */
export function isDocumentationClash(c: Conflict, fileKind: string): boolean {
  if (fileKind === 'local-example') return true;
  if (c.rule === 'MG-007') return true;
  if (c.classification.current === 'annotation') return true;
  return DOC_PATH.test(c.identityPath);
}

/** Merge one file with the sync precedence. */
export function mergeSyncFile(path: string, fileKind: string, base: string | undefined, current: string, incoming: string, decisions: Map<string, Decision> = new Map()): { text: string; clean: boolean; conflicts: Conflict[]; events: MergeEvent[]; docTakes: string[] } {
  const labels = { current: 'current', base: 'base', incoming: 'incoming' };
  const first = mergeFile(base, current, incoming, fileKind, { file: path, labels, resolutions: decisions });
  const doc = first.conflicts.filter((c) => isDocumentationClash(c, fileKind));
  const docTakes = doc.map((c) => conflictKey(c.rule, c.identityPath));
  let r = first;
  if (doc.length) {
    const res = new Map(decisions);
    for (const k of docTakes) res.set(k, { take: 'incoming' });
    r = mergeFile(base, current, incoming, fileKind, { file: path, labels, resolutions: res });
  }
  const events: MergeEvent[] = [...r.events];
  for (const c of doc) events.push({ kind: 'auto', rule: 'MG-011', file: path, identityPath: c.identityPath, detail: 'discarded-documentation', side: 'incoming', ...(c.values ? { values: c.values } : {}) });
  return { text: r.text, clean: r.clean, conflicts: r.conflicts, events, docTakes };
}

/** Build the triples: result path with base, current and incoming texts. */
export function buildTriples(root: string, B: Side | undefined, O: Side, pinned: PinResult, bo: SideMatch | undefined): Triple[] {
  const out = new Map<string, Triple>();
  const oToB = new Map<string, string>();
  if (bo) for (const [b, o] of bo.files) oToB.set(o, b);
  const usedO = new Set<string>();
  for (const [p, f] of pinned.files) {
    const bPath = f.b ?? (f.o ? oToB.get(f.o) : undefined);
    out.set(p, { path: p, incoming: f.text, ...(f.o ? { oPath: f.o, current: O.get(f.o)!.text } : {}), ...(bPath && B?.get(bPath) ? { bPath, base: B.get(bPath)!.text } : {}) });
    if (f.o) usedO.add(f.o);
  }
  for (const o of O.files.values()) {
    if (usedO.has(o.path)) continue;
    const folder = opFolderOf(root, o.path);
    const r = folder !== undefined ? o.path.replace(`/operations/${folder}/`, `/operations/${pinned.opResult.get(folder) ?? folder}/`) : o.path;
    const bPath = oToB.get(o.path);
    const t: Triple = { path: out.has(r) ? o.path : r, current: o.text, oPath: o.path, ...(bPath && B?.get(bPath) ? { bPath, base: B.get(bPath)!.text } : {}) };
    out.set(t.path, t);
  }
  return [...out.values()].sort((a, b) => codePointCompare(a.path, b.path));
}

/** Merge all triples. Operations removed upstream are removed as a whole when the tree did not change them. */
export function mergeTriples(root: string, triples: Triple[], O: Side, removedOps: Set<string>): MergeOutput {
  const out: MergeOutput = { writes: new Map(), conflicts: [], events: [], sides: new Map(), created: [], updated: [], removed: [], renamed: [], unchanged: 0 };
  // operation-level removal: all files of an O operation removed upstream must be unchanged
  const opEdited = new Map<string, boolean>();
  for (const t of triples) {
    const folder = t.oPath ? opFolderOf(root, t.oPath) : undefined;
    if (folder === undefined || !removedOps.has(folder)) continue;
    const edited = t.base === undefined || t.incoming !== undefined || !sameFile(root, t.base, t.current);
    opEdited.set(folder, (opEdited.get(folder) ?? false) || edited);
  }
  const conflict = (c: Omit<SyncConflict, 'id' | 'state'> & { mg?: string }) => {
    const id = conflictId(c.mg ?? c.rule, c.file, c.identityPath);
    out.conflicts.push({ ...c, id, state: 'open' });
  };
  for (const t of triples) {
    const kind = kindOf(root, t.path);
    const write = (text: string | null) => {
      if (t.oPath && t.oPath !== t.path) { out.writes.set(t.oPath, null); if (text !== null) out.renamed.push({ from: t.oPath, to: t.path }); }
      out.writes.set(t.path, text);
    };
    const { base, current, incoming } = t;
    if (current !== undefined && incoming !== undefined) {
      if (sameFile(root, current, incoming) || (base !== undefined && sameFile(root, base, incoming))) {
        if (t.oPath !== t.path) { write(current); } else out.unchanged++;
        continue;
      }
      if (base !== undefined && sameFile(root, base, current)) { write(incoming); if (t.oPath === t.path) out.updated.push(t.path); continue; }
      const m = mergeSyncFile(t.path, kind, base, current, incoming);
      out.events.push(...m.events);
      write(m.text);
      if (t.oPath === t.path) out.updated.push(t.path);
      if (!m.clean || m.docTakes.length) out.sides.set(t.path, { kind, ...(base !== undefined ? { base } : {}), current, incoming, docTakes: m.docTakes });
      for (const c of m.conflicts) {
        conflict({ rule: 'SP-002', mg: c.rule, file: t.path, identityPath: c.identityPath, validTakes: c.validTakes, ...(c.values ? { values: c.values } : {}), ...(c.lines ? { lines: c.lines } : {}), ...(c.detail ? { detail: c.detail } : {}) });
      }
      continue;
    }
    if (current === undefined && incoming !== undefined) {
      if (base === undefined) { write(incoming); out.created.push(t.path); continue; }
      if (sameFile(root, base, incoming)) { out.unchanged++; continue; }   // the tree deleted it; upstream did not change it
      out.sides.set(t.path, { kind, base, incoming, docTakes: [] });
      const values = { base: readSide(base, rootContextForKind(kind)).value, incoming: readSide(incoming, rootContextForKind(kind)).value };
      conflict({ rule: 'SP-002', mg: 'MG-002', file: t.path, identityPath: '', validTakes: validTakesFor('MG-002', values), values, detail: 'deleted-in-tree' });
      continue;
    }
    if (current !== undefined && incoming === undefined) {
      if (base === undefined) { out.unchanged++; continue; }             // tree-only file
      const folder = t.oPath ? opFolderOf(root, t.oPath) : undefined;
      const edited = folder !== undefined && removedOps.has(folder) ? opEdited.get(folder)! : !sameFile(root, base, current);
      if (!edited) { out.writes.set(t.oPath ?? t.path, null); out.removed.push(t.oPath ?? t.path); continue; }
      if (sameFile(root, base, current) && folder !== undefined && removedOps.has(folder)) { out.unchanged++; continue; } // kept with its edited operation
      out.sides.set(t.path, { kind, base, current, docTakes: [] });
      const values = { base: readSide(base, rootContextForKind(kind)).value, current: readSide(current, rootContextForKind(kind)).value };
      conflict({ rule: 'SP-002', mg: 'MG-002', file: t.oPath ?? t.path, identityPath: '', validTakes: validTakesFor('MG-002', values), values, detail: 'removed-upstream' });
    }
  }
  // an edited operation removed upstream: one conflict on operation.yaml decides the whole folder
  for (const c of out.conflicts) {
    if (c.mg !== 'MG-002' || c.identityPath !== '' || !c.file.endsWith('/operation.yaml')) continue;
    const folder = opFolderOf(root, c.file);
    if (folder === undefined || !removedOps.has(folder)) continue;
    const conflicted = new Set(out.conflicts.map((x) => x.file));
    c.related = [...O.files.values()].filter((f) => f.op === folder && !conflicted.has(f.path)).map((f) => f.path).sort(codePointCompare);
  }
  out.conflicts.sort((a, b) => codePointCompare(a.file, b.file) || codePointCompare(a.identityPath, b.identityPath));
  return out;
}
