/**
 * Change ledger (DD §6.17.2, M-68): file changes with rename pairing, node changes by two-way identity-path diff
 * (the merge engine's `diffValues`), link header lines and comments. API changes are added by `review.ts`. Track D2.
 */
import { posix } from 'node:path';
import { parse as parseYamlText } from 'yaml';
import { canonicalJson, codePointCompare, isPlainObject, pointerOf, sha256 } from '../util/canon.ts';
import { rootContextForKind } from '../oas/context.ts';
import { diffValues, sim } from '../merge/diff.ts';
import { childDesc, elemDesc, elementIds, jk, kindOf, readSide, rootDesc, splitIdPath, type SideDoc } from '../merge/model.ts';
import { resolveLink } from '../layout/linkGraph.ts';
import { classify, type Tree, type TreeFileKind } from '../layout/tree.ts';
import { rangeOfPointer } from '../assemble/assemble.ts';
import type { RepoPath } from '../store/store.ts';
import { MANIFEST_PATH, type Side, type SideFile } from './sides.ts';
import type { FileStatus, LedgerEntry } from './types.ts';

export interface FileChange {
  /** head path (base path for removals) */
  path: RepoPath;
  fromPath?: RepoPath;
  status: FileStatus;
  kind: TreeFileKind | 'manifest';
  base?: SideFile;
  head?: SideFile;
}

export function kindOfPath(tree: Tree, p: RepoPath): TreeFileKind | 'manifest' {
  if (p === MANIFEST_PATH) return 'manifest';
  return classify(tree.relOf(p), tree.manifest.layout.templates).kind;
}

const YAML_KINDS = new Set<string>(['root', 'operation', 'local-schema', 'local-example', 'shared-enum', 'shared-type', 'shared-error', 'shared-exception', 'security-scheme', 'export']);

function valueForSim(text: string): unknown {
  try { return parseYamlText(text.replace(/^#.*$/gm, '')); } catch { return text; }
}

/** Changed files between two sides, with rename pairing (identical content first, then similarity ≥ 0.5 per kind). */
export function fileChanges(base: Side, head: Side): FileChange[] {
  const out: FileChange[] = [];
  const removed: SideFile[] = [];
  const added: SideFile[] = [];
  const paths = [...new Set([...base.files.keys(), ...head.files.keys()])].sort(codePointCompare);
  for (const p of paths) {
    const b = base.files.get(p), h = head.files.get(p);
    if (b && h) {
      if (b.sha256 !== h.sha256) out.push({ path: p, status: 'modified', kind: kindOfPath(head.tree, p), base: b, head: h });
    } else if (b) removed.push(b);
    else if (h) added.push(h);
  }
  const usedR = new Set<RepoPath>();
  const usedA = new Set<RepoPath>();
  const pairs: [SideFile, SideFile][] = [];
  // 1. identical content
  const bySha = new Map<string, SideFile[]>();
  for (const r of removed) bySha.set(r.sha256, [...(bySha.get(r.sha256) ?? []), r]);
  for (const a of added) {
    const cands = (bySha.get(a.sha256) ?? []).filter((r) => !usedR.has(r.path));
    if (!cands.length) continue;
    const r = cands.find((x) => posix.basename(x.path) === posix.basename(a.path)) ?? cands[0]!;
    usedR.add(r.path); usedA.add(a.path); pairs.push([r, a]);
  }
  // 2. similarity within one file kind
  const R = removed.filter((r) => !usedR.has(r.path) && YAML_KINDS.has(kindOfPath(base.tree, r.path)));
  const A = added.filter((a) => !usedA.has(a.path) && YAML_KINDS.has(kindOfPath(head.tree, a.path)));
  if (R.length && A.length && R.length * A.length <= 250_000) {
    const rv = new Map(R.map((r) => [r.path, valueForSim(r.text)]));
    const av = new Map(A.map((a) => [a.path, valueForSim(a.text)]));
    const cands: { r: SideFile; a: SideFile; s: number }[] = [];
    for (const r of R) for (const a of A) {
      if (kindOfPath(base.tree, r.path) !== kindOfPath(head.tree, a.path)) continue;
      const s = sim(rv.get(r.path), av.get(a.path));
      if (s >= 0.5) cands.push({ r, a, s });
    }
    cands.sort((x, y) => y.s - x.s || codePointCompare(x.r.path, y.r.path) || codePointCompare(x.a.path, y.a.path));
    for (const c of cands) {
      if (usedR.has(c.r.path) || usedA.has(c.a.path)) continue;
      usedR.add(c.r.path); usedA.add(c.a.path); pairs.push([c.r, c.a]);
    }
  }
  for (const [r, a] of pairs) out.push({ path: a.path, fromPath: r.path, status: 'renamed', kind: kindOfPath(head.tree, a.path), base: r, head: a });
  for (const r of removed) if (!usedR.has(r.path)) out.push({ path: r.path, status: 'removed', kind: kindOfPath(base.tree, r.path), base: r });
  for (const a of added) if (!usedA.has(a.path)) out.push({ path: a.path, status: 'added', kind: kindOfPath(head.tree, a.path), head: a });
  return out.sort((x, y) => codePointCompare(x.path, y.path) || codePointCompare(x.fromPath ?? '', y.fromPath ?? ''));
}

/** JSON pointer of the node at an identity path (for line lookup). */
export function pointerOfIdPath(value: unknown, rootCtx: string, idPath: string): string {
  let cur = value;
  let d = rootDesc(rootCtx);
  const segs: (string | number)[] = [];
  for (const step of splitIdPath(idPath)) {
    if (cur === undefined) break;
    const { ctx } = kindOf(d, cur);
    if ('key' in step) {
      if (!isPlainObject(cur)) break;
      segs.push(step.key);
      cur = cur[step.key];
      d = childDesc(ctx, step.key);
    } else {
      if (!Array.isArray(cur)) break;
      const i = elementIds(ctx, d.key, cur).indexOf(step.id);
      if (i < 0) break;
      segs.push(i);
      cur = cur[i];
      d = elemDesc(ctx);
    }
  }
  return pointerOf(segs);
}

/** Generic structural diff (manifest, sync record, template files): maps recurse, everything else compares whole. */
export function genericDiff(before: unknown, after: unknown, path = ''): { identityPath: string; action: 'add' | 'remove' | 'replace'; before?: unknown; after?: unknown }[] {
  if (canonicalJson(before) === canonicalJson(after)) return [];
  if (before === undefined) return [{ identityPath: path, action: 'add', after }];
  if (after === undefined) return [{ identityPath: path, action: 'remove', before }];
  if (isPlainObject(before) && isPlainObject(after)) {
    const out: ReturnType<typeof genericDiff> = [];
    for (const k of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort(codePointCompare)) out.push(...genericDiff(before[k], after[k], jk(path, k)));
    return out;
  }
  return [{ identityPath: path, action: 'replace', before, after }];
}

export class IdGen {
  private used = new Set<string>();
  make(...parts: (string | undefined)[]): string {
    const base = sha256(parts.map((p) => p ?? '').join('\u0000')).slice(0, 12);
    let id = base; let n = 2;
    while (this.used.has(id)) id = `${base}-${n++}`;
    this.used.add(id);
    return id;
  }
}

export interface FileLedger { change: FileChange; fileEntry: LedgerEntry; entries: LedgerEntry[]; baseDoc?: SideDoc; headDoc?: SideDoc; rootCtx: string }

const parseSafe = (text: string, json: boolean): unknown => {
  try { return json ? JSON.parse(text) : parseYamlText(text); } catch { return undefined; }
};

/** Ledger entries of one changed file. */
export function fileLedger(ch: FileChange, base: Side, head: Side, ids: IdGen, renameMap: Map<RepoPath, RepoPath>): FileLedger {
  const rootCtx = rootContextForKind(ch.kind);
  const fileEntry: LedgerEntry = { id: ids.make('file', ch.path, ch.fromPath, ch.status), kind: 'file', file: ch.path, status: ch.status, ...(ch.fromPath ? { fromFile: ch.fromPath } : {}) };
  const res: FileLedger = { change: ch, fileEntry, entries: [], rootCtx };
  if (!ch.base || !ch.head) return res;
  const node = (e: Omit<LedgerEntry, 'id'>): LedgerEntry => ({ id: ids.make(e.kind, ch.path, e.identityPath, e.action, e.link?.target), ...e });
  if (ch.kind === 'manifest' || ch.kind === 'sync-record' || ch.kind === 'template-file') {
    const json = ch.kind === 'sync-record';
    for (const d of genericDiff(parseSafe(ch.base.text, json), parseSafe(ch.head.text, json))) {
      res.entries.push(node({ kind: 'node', file: ch.path, identityPath: d.identityPath, action: d.action, ...(d.before !== undefined ? { before: d.before } : {}), ...(d.after !== undefined ? { after: d.after } : {}) }));
    }
    if (!res.entries.length) fileEntry.formattingOnly = true;
    return res;
  }
  if (!YAML_KINDS.has(ch.kind)) return res;
  const b = readSide(ch.base.text, rootCtx);
  const h = readSide(ch.head.text, rootCtx);
  res.baseDoc = b; res.headDoc = h;
  if (!b.ok || !h.ok) return res;
  const headTreeFile = head.tree.file(ch.path);
  const baseTreeFile = base.tree.file(ch.fromPath ?? ch.path);
  for (const c of diffValues(b.value, h.value, rootCtx)) {
    const useHead = c.action !== 'remove';
    const ptr = pointerOfIdPath(useHead ? h.value : b.value, rootCtx, c.identityPath);
    const r = useHead ? (headTreeFile ? rangeOfPointer(head.tree, ch.path, ptr) : undefined) : (baseTreeFile ? rangeOfPointer(base.tree, baseTreeFile.path, ptr) : undefined);
    res.entries.push(node({
      kind: 'node', file: ch.path, identityPath: c.identityPath, action: c.action,
      ...(c.before !== undefined ? { before: c.before } : {}), ...(c.after !== undefined ? { after: c.after } : {}),
      ...(r ? { line: r.startLine } : {}),
    }));
  }
  // link header lines (targets resolved to repository paths)
  const bl = new Map<RepoPath, string>();
  const hl = new Map<RepoPath, string>();
  for (const l of b.header.links) bl.set(resolveLink(ch.fromPath ?? ch.path, l.target), l.kind);
  for (const l of h.header.links) hl.set(resolveLink(ch.path, l.target), l.kind);
  const seenAfter = new Set<RepoPath>();
  for (const [t, k] of [...bl].sort((x, y) => codePointCompare(x[0], y[0]))) {
    const mapped = renameMap.get(t);
    if (hl.has(t)) {
      seenAfter.add(t);
      if (hl.get(t) !== k) res.entries.push(node({ kind: 'link', file: ch.path, action: 'kind-changed', link: { target: t, before: k, after: hl.get(t)! } }));
    } else if (mapped && hl.has(mapped)) {
      seenAfter.add(mapped);
      res.entries.push(node({ kind: 'link', file: ch.path, action: 'retargeted', link: { target: mapped, before: k, after: hl.get(mapped)! }, before: t, after: mapped }));
    } else {
      res.entries.push(node({ kind: 'link', file: ch.path, action: 'removed', link: { target: t, before: k } }));
    }
  }
  for (const [t, k] of [...hl].sort((x, y) => codePointCompare(x[0], y[0]))) {
    if (!seenAfter.has(t)) res.entries.push(node({ kind: 'link', file: ch.path, action: 'added', link: { target: t, after: k } }));
  }
  // header comments and malformed link lines
  const hdr = (s: SideDoc) => canonicalJson([s.header.comments, s.header.malformed.map((m) => m.raw)]);
  if (hdr(b) !== hdr(h)) res.entries.push(node({ kind: 'comment', file: ch.path, identityPath: '#header', action: 'replace', before: b.header.comments, after: h.header.comments }));
  // node comments by identity path and slot
  const cps = [...new Set([...b.comments.keys(), ...h.comments.keys()])].sort(codePointCompare);
  for (const p of cps) {
    const x = b.comments.get(p), y = h.comments.get(p);
    if (canonicalJson(x ?? {}) === canonicalJson(y ?? {})) continue;
    res.entries.push(node({ kind: 'comment', file: ch.path, identityPath: p, action: 'replace', ...(x ? { before: x } : {}), ...(y ? { after: y } : {}) }));
  }
  if (!res.entries.length) fileEntry.formattingOnly = true;
  return res;
}
