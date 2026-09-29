/**
 * Copy-group and template-part collapse (DD §6.17.3, M-69). Track D2.
 *
 * Each member's node entries become normalized edits: reference targets that are copy-group members are replaced by
 * the group's origin path (copy identity, HLD §2.1), other schema references by the schema name, and the member's own
 * name (and for template parts the operationId placeholders) is dropped. Members are partitioned by identical edit
 * lists, documentation included.
 */
import { posix } from 'node:path';
import { stringify as yamlStringify } from 'yaml';
import { canonicalJson, codePointCompare, isPlainObject } from '../util/canon.ts';
import { resolveLink } from '../layout/linkGraph.ts';
import { pascal } from '../layout/naming.ts';
import { childDesc, elemDesc, elementIds, je, jk, kindOf, rootDesc } from '../merge/model.ts';
import type { RepoPath } from '../store/store.ts';
import type { Side } from './sides.ts';
import type { FileLedger, IdGen } from './ledger.ts';
import type { CopyGroupItem, CopyPartition, LedgerEntry, NormEdit } from './types.ts';

export const TEMPLATE_MARKER = 'x-apispectree-template';

const REF_LIKE = /^\.{1,2}\/.*\.yaml$/;

/** Normalize a value under copy identity as seen from `file` on `side`. */
export function normalizeValue(v: unknown, file: RepoPath, side: Side, subst: [string, string][]): unknown {
  const ref = (s: string): string => {
    const t = resolveLink(file, s);
    const g = side.linkGraph.groupOf.get(t);
    if (g) return `group:${g}`;
    const n = side.tree.schemaByFile.get(t)?.name;
    return n ? `name:${n}` : `file:${posix.basename(t)}`;
  };
  const str = (s: string): string => {
    if (REF_LIKE.test(s)) return ref(s);
    let out = s;
    for (const [from, to] of subst) if (from) out = out.split(from).join(to);
    return out;
  };
  const walk = (x: unknown): unknown => {
    if (typeof x === 'string') return str(x);
    if (Array.isArray(x)) return x.map(walk);
    if (isPlainObject(x)) {
      const o: Record<string, unknown> = {};
      for (const [k, y] of Object.entries(x)) o[str(k)] = walk(y);
      return o;
    }
    return x;
  };
  return walk(v);
}

function yamlOf(v: unknown): string {
  if (v === undefined) return '(absent)';
  return yamlStringify(v, { lineWidth: 0 }).replace(/\n$/, '');
}

/** Small YAML diff of one member's raw entries. */
export function entryDiff(entries: LedgerEntry[], relPath?: (p: string) => string): string {
  const out: string[] = [];
  for (const e of entries) {
    const p = relPath ? relPath(e.identityPath ?? '') : e.identityPath ?? '';
    out.push(`@@ ${p === '' ? '/' : p} (${e.action}${e.kind === 'comment' ? ', comment' : ''})`);
    if (e.before !== undefined) for (const l of yamlOf(e.before).split('\n')) out.push(`- ${l}`);
    if (e.after !== undefined) for (const l of yamlOf(e.after).split('\n')) out.push(`+ ${l}`);
  }
  return out.join('\n');
}

interface MemberEdits { file: RepoPath; operationId?: string; entries: LedgerEntry[]; edits: NormEdit[] }

function partition(members: MemberEdits[], relPath?: (m: MemberEdits) => (p: string) => string): { identical?: CopyPartition; variants: CopyPartition[] } {
  const parts = new Map<string, MemberEdits[]>();
  for (const m of members) {
    const k = canonicalJson(m.edits);
    parts.set(k, [...(parts.get(k) ?? []), m]);
  }
  const list = [...parts.values()].map((ms) => ms.sort((a, b) => codePointCompare(a.file, b.file)))
    .sort((a, b) => b.length - a.length || codePointCompare(a[0]!.file, b[0]!.file));
  const mk = (ms: MemberEdits[]): CopyPartition => ({
    members: ms.map((m) => ({ file: m.file, ...(m.operationId ? { operationId: m.operationId } : {}) })),
    edits: ms[0]!.edits,
    diff: entryDiff(ms[0]!.entries, relPath?.(ms[0]!)),
  });
  if (!list.length) return { variants: [] };
  return { identical: mk(list[0]!), variants: list.slice(1).map(mk) };
}

const editOf = (e: LedgerEntry, p: string, b: unknown, c: unknown): NormEdit => ({
  p: e.kind === 'comment' ? `#comment:${p}` : p, a: e.action ?? '', ...(b !== undefined ? { b } : {}), ...(c !== undefined ? { c } : {}),
});

export interface CollapseInput {
  base: Side;
  head: Side;
  ledgers: Map<RepoPath, FileLedger>;
  claimed: (e: LedgerEntry) => boolean;
  ids: IdGen;
}

/** Copy groups (head link graph plus base-only groups). Returns the items and the entries each one claims. */
export function copyGroupItems(i: CollapseInput): { items: CopyGroupItem[]; claims: Map<string, LedgerEntry[]> } {
  const { base, head, ledgers } = i;
  const items: CopyGroupItem[] = [];
  const claims = new Map<string, LedgerEntry[]>();
  const origins = [...new Set([...head.linkGraph.groups.keys(), ...base.linkGraph.groups.keys()])].sort(codePointCompare);
  const byFrom = new Map<RepoPath, FileLedger>();
  for (const l of ledgers.values()) if (l.change.fromPath) byFrom.set(l.change.fromPath, l);
  for (const origin of origins) {
    const hg = head.linkGraph.groups.get(origin), bg = base.linkGraph.groups.get(origin);
    const copies = [...new Set([...(hg?.members ?? []), ...(bg?.members ?? [])])];
    if (!copies.length) continue;
    const members = [...new Set([origin, ...copies])].sort(codePointCompare);
    const derived = [...new Set([...(hg?.derived ?? []), ...(bg?.derived ?? [])])].sort(codePointCompare);
    const me: MemberEdits[] = [];
    const notUpdated: CopyGroupItem['notUpdated'] = [];
    const opOf = (p: RepoPath) => head.tree.file(p)?.operationId ?? base.tree.file(p)?.operationId;
    for (const m of members) {
      const l = ledgers.get(m) ?? byFrom.get(m);
      const inHead = head.files.has(l?.change.path ?? m), inBase = base.files.has(l?.change.fromPath ?? m);
      if (!inHead || !inBase) continue; // added or removed members are listed with their operation
      const op = opOf(m);
      const entries = (l?.entries ?? []).filter((e) => e.kind === 'node' || e.kind === 'comment');
      const selfB = base.tree.schemaByFile.get(l?.change.fromPath ?? m)?.name ?? '';
      const selfH = head.tree.schemaByFile.get(m)?.name ?? '';
      const edits = entries.map((e) => editOf(e, e.identityPath ?? '',
        e.before === undefined ? undefined : normalizeValue(e.before, l!.change.fromPath ?? m, base, [[selfB, '{{self}}']]),
        e.after === undefined ? undefined : normalizeValue(e.after, m, head, [[selfH, '{{self}}']])));
      if (!edits.length) notUpdated.push({ file: m, ...(op ? { operationId: op } : {}) });
      else me.push({ file: m, ...(op ? { operationId: op } : {}), entries, edits });
    }
    if (!me.length) continue;
    const id = i.ids.make('copy-group', origin);
    const derivedUpdated: CopyGroupItem['derivedUpdated'] = [];
    const derivedNotUpdated: CopyGroupItem['derivedNotUpdated'] = [];
    for (const d of derived) {
      const l = ledgers.get(d);
      const op = opOf(d);
      const rec = { file: d, ...(op ? { operationId: op } : {}) };
      if (l && l.entries.some((e) => e.kind === 'node' || e.kind === 'comment')) derivedUpdated.push(rec); else derivedNotUpdated.push(rec);
    }
    const { identical, variants } = partition(me);
    const claim = me.flatMap((m) => m.entries).filter((e) => !i.claimed(e));
    claims.set(id, claim);
    items.push({ id, kind: 'copy', key: origin, ...(identical ? { identical } : {}), variants, notUpdated, derivedNotUpdated, derivedUpdated, entries: claim.map((e) => e.id) });
  }
  return { items, claims };
}

/** Identity paths of nodes marked `x-apispectree-template` in an operation value → marker. */
export function templateMarks(value: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (v: unknown, d: ReturnType<typeof rootDesc>, path: string) => {
    const { ctx } = kindOf(d, v);
    if (Array.isArray(v)) {
      const ids = elementIds(ctx, d.key, v);
      v.forEach((el, k) => walk(el, elemDesc(ctx), je(path, ids[k]!)));
    } else if (isPlainObject(v)) {
      if (typeof v[TEMPLATE_MARKER] === 'string') out.set(path, v[TEMPLATE_MARKER] as string);
      for (const [k, x] of Object.entries(v)) walk(x, childDesc(ctx, k), jk(path, k));
    }
  };
  if (value !== undefined) walk(value, rootDesc('Operation'), '');
  return out;
}

/** The marked ancestor (or self) of an identity path. */
export function markedAncestor(marks: Map<string, string>, p: string): string | undefined {
  let best: string | undefined;
  for (const m of marks.keys()) {
    if (p === m || m === '' || p.startsWith(m + '/') || p.startsWith(m + '[')) {
      if (best === undefined || m.length > best.length) best = m;
    }
  }
  return best;
}

/** Template-part groups: nodes carrying the same `x-apispectree-template` marker in several operations. */
export function templateGroupItems(i: CollapseInput): { items: CopyGroupItem[]; claims: Map<string, LedgerEntry[]> } {
  const { base, head, ledgers } = i;
  const items: CopyGroupItem[] = [];
  const claims = new Map<string, LedgerEntry[]>();
  // marker → member (operationId) → marked path at head (or base)
  const groups = new Map<string, Map<string, { file: RepoPath; headPath?: string; basePath?: string }>>();
  const note = (side: 'head' | 'base', s: Side) => {
    for (const f of s.tree.operationFiles()) {
      if (!f.operationId) continue;
      for (const [p, marker] of templateMarks(f.value)) {
        const g = groups.get(marker) ?? new Map();
        const m = g.get(f.operationId) ?? { file: f.path };
        if (side === 'head') { m.headPath = p; m.file = f.path; } else m.basePath = p;
        g.set(f.operationId, m);
        groups.set(marker, g);
      }
    }
  };
  note('head', head);
  note('base', base);
  for (const marker of [...groups.keys()].sort(codePointCompare)) {
    const g = groups.get(marker)!;
    if (g.size < 1) continue;
    const me: MemberEdits[] = [];
    const notUpdated: CopyGroupItem['notUpdated'] = [];
    const rel = new Map<string, (p: string) => string>();
    for (const [op, m] of [...g].sort((a, b) => codePointCompare(a[0], b[0]))) {
      if (m.headPath === undefined || m.basePath === undefined) continue; // part added or removed: per operation
      const l = ledgers.get(m.file);
      const hv = head.tree.file(m.file)?.value;
      const bv = base.tree.file(l?.change.fromPath ?? m.file)?.value;
      const hm = templateMarks(hv), bm = templateMarks(bv);
      const entries = (l?.entries ?? []).filter((e) => {
        if (e.kind !== 'node' && e.kind !== 'comment') return false;
        const p = e.identityPath ?? '';
        const a = e.action === 'remove' ? markedAncestor(bm, p) ?? markedAncestor(hm, p) : markedAncestor(hm, p) ?? markedAncestor(bm, p);
        return a !== undefined && (a === m.headPath || a === m.basePath);
      });
      const subst: [string, string][] = [[op, '{{opId}}']];
      try { subst.unshift([pascal(op), '{{Op}}']); } catch { /* non-ASCII */ }
      const relOf = (p: string) => (p.startsWith(m.headPath!) ? p.slice(m.headPath!.length) : p.startsWith(m.basePath!) ? p.slice(m.basePath!.length) : p);
      rel.set(m.file, relOf);
      const edits = entries.map((e) => editOf(e, relOf(e.identityPath ?? ''),
        e.before === undefined ? undefined : normalizeValue(e.before, l!.change.fromPath ?? m.file, base, subst),
        e.after === undefined ? undefined : normalizeValue(e.after, m.file, head, subst)));
      if (!edits.length) notUpdated.push({ file: m.file, operationId: op });
      else me.push({ file: m.file, operationId: op, entries, edits });
    }
    if (!me.length) continue;
    const unclaimed = me.flatMap((m) => m.entries).filter((e) => !i.claimed(e));
    if (!unclaimed.length) continue;
    const id = i.ids.make('template-group', marker);
    const { identical, variants } = partition(me, (m) => rel.get(m.file)!);
    claims.set(id, unclaimed);
    items.push({ id, kind: 'template', key: marker, ...(identical ? { identical } : {}), variants, notUpdated, derivedNotUpdated: [], derivedUpdated: [], entries: unclaimed.map((e) => e.id) });
  }
  return { items, claims };
}
