/**
 * Pinning (HLD §3.3 "Placement stability", DD §6.13.9; M-61). Track D3.
 *
 * Builds theirs `T` from the new upstream tree `T0` so that every matched entity keeps the current tree's placement,
 * folder and name: `T0` content is re-homed into `O`'s layout through a relocation map (`dest`), references are
 * rewritten, and copy-group links are recomputed with `O`'s origin. The placement that split would choose now is kept
 * aside as a `PlacementMigration` (SP-003).
 */
import { posix } from 'node:path';
import { codePointCompare, isPlainObject, sha256 } from '../../util/canon.ts';
import { classify } from '../../layout/tree.ts';
import { pascal } from '../../layout/naming.ts';
import { decodeName } from '../../layout/encode.ts';
import { rootContextForKind } from '../../oas/context.ts';
import { serializeValue } from '../../yaml/serialize.ts';
import { makeFinding, type Finding } from '../../report/types.ts';
import { getAt, parsePointer } from '../../util/canon.ts';
import { opFolderOf, relLink, resolveRef, rewriteRefs, withOpFolder, type Link, type SFile, type Side } from './side.ts';
import type { SideMatch } from './match.ts';

export interface PinnedFile {
  path: string;
  text: string;
  /** providing file of T0 */
  src: string;
  /** matched current-tree file (pinned) */
  o?: string;
  /** matched base file */
  b?: string;
}

export interface PlacementMigration {
  id: string;
  component: string;
  /** the upstream change row of HLD §3.3 */
  reason: 'error-model-use' | 'shape-change' | 'body-root-use' | 'status-class-change' | 'extraction' | 'unused' | 'category-change' | 'placement-change';
  /** optional migrations break no rule (extraction row) */
  optional: boolean;
  from: { kind: string; files: string[] };
  to: { kind: string; files: string[] };
  creates: string[];
  removes: string[];
  moves: { from: string; to: string }[];
  links: { file: string; kind: string; target: string }[];
  publicNameChanges: { from: string; to: string }[];
}

export interface OperationRename { from: string; to: string; route?: string; breaking: boolean; side: 'upstream' | 'tree' }

export interface PinResult {
  files: Map<string, PinnedFile>;
  /** T0 path → result paths hosting its content */
  dest: Map<string, string[]>;
  migrations: PlacementMigration[];
  opRenames: OperationRename[];
  renameConflicts: { base: string; current: string; incoming: string }[];
  /** O operation folder → result folder */
  opResult: Map<string, string>;
  findings: Finding[];
}

export interface PinInput {
  root: string;
  B?: Side;
  O: Side;
  T0: Side;
  /** T0 → B */
  tb?: SideMatch;
  /** B → O */
  bo?: SideMatch;
  /** T0 → O (entities new since the base, or everything on a first sync) */
  to: SideMatch;
  names?: Record<string, string>;
  operationIds?: Record<string, string>;
}

/** Link Objects and other `operationId` references follow the pinned operation folders. */
function renameOperationIds(v: unknown, resultOp: Map<string, string>): unknown {
  if (Array.isArray(v)) return v.map((x) => renameOperationIds(x, resultOp));
  if (!isPlainObject(v)) return v;
  const o: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) o[k] = k === 'operationId' && typeof x === 'string' && resultOp.has(x) ? resultOp.get(x)! : renameOperationIds(x, resultOp);
  return o;
}

const isLocal = (p: string, root: string) => opFolderOf(root, p) !== undefined && /\/schemas\/[^/]+\.yaml$/.test(p);
const kindOfPath = (root: string, p: string) => classify(root ? p.slice(root.length + 1) : p, 'templates').kind;
const placementKind = (root: string, p: string) => { const k = kindOfPath(root, p); return k === 'local-schema' ? 'copies' : k; };

export function pin(inp: PinInput): PinResult {
  const { root, B, O, T0, tb, bo, to } = inp;
  const res: PinResult = { files: new Map(), dest: new Map(), migrations: [], opRenames: [], renameConflicts: [], opResult: new Map(), findings: [] };
  const oToB = new Map<string, string>();
  if (bo) for (const [b, o] of bo.files) oToB.set(o, b);

  // operation folders
  const resultOp = new Map<string, string>();
  for (const op of [...T0.ops.keys()].sort(codePointCompare)) {
    const bop = tb?.ops.get(op);
    const oop = bop !== undefined ? bo?.ops.get(bop) : to.ops.get(op);
    let r = op;
    if (oop !== undefined) {
      if (bop !== undefined && op !== bop && oop === bop) {
        r = op;
        res.opRenames.push({ from: oop, to: op, ...(T0.ops.get(op)?.route ? { route: T0.ops.get(op)!.route! } : {}), breaking: true, side: 'upstream' });
      } else if (bop !== undefined && op !== bop && oop !== bop && oop !== op) {
        r = oop;
        res.renameConflicts.push({ base: bop, current: oop, incoming: op });
      } else r = oop;
      res.opResult.set(oop, r);
    }
    resultOp.set(op, r);
  }
  if (bo) for (const [bop, oop] of bo.ops) if (!res.opResult.has(oop)) res.opResult.set(oop, oop);
  for (const oop of O.ops.keys()) if (!res.opResult.has(oop)) res.opResult.set(oop, oop);
  const retargetO = (o: string) => { const f = opFolderOf(root, o); return f === undefined ? o : withOpFolder(root, o, res.opResult.get(f) ?? f); };
  const translate = (t: string) => { const f = opFolderOf(root, t); return f === undefined ? t : withOpFolder(root, t, resultOp.get(f) ?? f); };

  const dest = res.dest;
  const provider = new Map<string, { src: string; o?: string; b?: string }>();
  const redirect = new Map<string, string>();
  const inline = new Set<string>();
  const host = (t: string, r: string, o?: string, b?: string) => {
    dest.set(t, [...(dest.get(t) ?? []), r]);
    if (!provider.has(r)) provider.set(r, { src: t, ...(o ? { o } : {}), ...(b ? { b } : {}) });
  };

  // 1. matched files
  const unmatched: SFile[] = [];
  for (const t of [...T0.files.values()].sort((a, b) => codePointCompare(a.path, b.path))) {
    const b = tb?.files.get(t.path);
    const o = b !== undefined ? bo?.files.get(b) : to.files.get(t.path);
    if (o !== undefined) host(t.path, retargetO(o), o, b);
    else if (b !== undefined) {
      const bf = B!.get(b)!;
      const r = t.op !== undefined ? withOpFolder(root, b, resultOp.get(t.op) ?? t.op) : b;
      host(t.path, r, undefined, b);
      void bf;
    } else unmatched.push(t);
  }

  // 2. unmatched files: placement changes, new copies, pinned extractions, new entities
  const byComp = new Map<string, SFile[]>();
  const plain: SFile[] = [];
  for (const t of unmatched) {
    if (t.comp && B && !t.comp.startsWith('x:')) byComp.set(t.comp, [...(byComp.get(t.comp) ?? []), t]);
    else plain.push(t);
  }
  const migrate = (m: Omit<PlacementMigration, 'id' | 'creates' | 'removes' | 'moves' | 'links' | 'publicNameChanges'>) => {
    const fromSet = new Set(m.from.files);
    const toSet = new Set(m.to.files);
    const creates = m.to.files.filter((p) => !fromSet.has(p)).sort(codePointCompare);
    const removes = m.from.files.filter((p) => !toSet.has(p)).sort(codePointCompare);
    const moves = creates.length === 1 && removes.length === 1 ? [{ from: removes[0]!, to: creates[0]! }] : [];
    const name = (p: string) => decodeName(posix.basename(p, '.yaml'));
    const fromNames = [...new Set(m.from.files.filter((p) => !p.includes('/examples/')).map(name))].sort(codePointCompare);
    const toNames = [...new Set(m.to.files.filter((p) => !p.includes('/examples/')).map(name))].sort(codePointCompare);
    const publicNameChanges = fromNames.join() === toNames.join() ? [] : fromNames.length === 1 && toNames.length === 1 ? [{ from: fromNames[0]!, to: toNames[0]! }]
      : [...fromNames.filter((n) => !toNames.includes(n)).map((n) => ({ from: n, to: '' })), ...toNames.filter((n) => !fromNames.includes(n)).map((n) => ({ from: '', to: n }))];
    const links: PlacementMigration['links'] = [];
    for (const p of m.to.files) {
      const src = [...T0.files.values()].find((f) => translate(f.path) === p);
      for (const l of src?.links ?? []) links.push({ file: p, kind: l.kind, target: relLink(p, translate(resolveRef(src!.path, l.target))) });
    }
    res.migrations.push({ ...m, id: sha256(`${m.component}\0${m.from.files.join()}\0${m.to.files.join()}`).slice(0, 12), creates, removes, moves, links, publicNameChanges });
  };

  for (const [comp, ts] of [...byComp].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const bC = B!.compFiles(comp).map((f) => f.path);
    const oC = bC.map((b) => bo?.files.get(b)).filter((x): x is string => x !== undefined);
    if (!bC.length) { plain.push(...ts); continue; }
    if (!oC.length) {
      // the tree deleted every file of the component: pair with the base file so that delete/modify applies
      for (const t of ts) { const b = bC.find((x) => B!.opOf(x) === tb?.ops.get(t.op ?? '')) ?? bC[0]!; host(t.path, t.op !== undefined ? translate(t.path) : b, undefined, b); }
      continue;
    }
    const oShared = oC.filter((p) => !isLocal(p, root));
    const oLocal = oC.filter((p) => isLocal(p, root));
    const tAll = T0.compFiles(comp).map((f) => f.path);
    const tSharedMatched = tAll.filter((p) => !isLocal(p, root) && dest.has(p));
    const tLocal = ts.filter((t) => isLocal(t.path, root));
    const tShared = ts.filter((t) => !isLocal(t.path, root));
    const rec = T0.placements.get(comp);
    if (oShared.length && tLocal.length && tSharedMatched.length) {
      // local copies of a shared file (body-root use of a shared scalar): references stay on the shared file
      for (const t of tLocal) redirect.set(t.path, tSharedMatched[0]!);
      migrate({ component: comp, reason: 'body-root-use', optional: false, from: { kind: placementKind(root, oShared[0]!), files: oShared.map(retargetO) }, to: { kind: 'shared+local-copies', files: [...oShared.map(retargetO), ...tLocal.map((t) => translate(t.path))].sort(codePointCompare) } });
      continue;
    }
    if (oShared.length && tLocal.length) {
      // split would now copy the component (demotion, shape change, status class change): keep the shared file
      const origin = [...tLocal].sort((a, b) => codePointCompare(a.op ?? '', b.op ?? ''))[0]!;
      const r = retargetO(oShared[0]!);
      for (const t of [...tLocal].sort((a, b) => (a === origin ? -1 : b === origin ? 1 : codePointCompare(a.path, b.path)))) host(t.path, r, oShared[0], oToB.get(oShared[0]!));
      const why: PlacementMigration['reason'] = kindOfPath(root, oShared[0]!) === 'shared-error' ? 'error-model-use' : kindOfPath(root, oShared[0]!) === 'shared-enum' || kindOfPath(root, oShared[0]!) === 'shared-type' ? 'shape-change' : 'placement-change';
      migrate({ component: comp, reason: why, optional: false, from: { kind: placementKind(root, oShared[0]!), files: [r] }, to: { kind: 'copies', files: tLocal.map((t) => translate(t.path)).sort(codePointCompare) } });
      continue;
    }
    if (oLocal.length && tShared.length) {
      // split would now share the component (e.g. `default` became an error response): keep the copies
      const s = tShared[0]!;
      const hosts = oLocal.filter((o) => { const f = opFolderOf(root, o)!; return [...resultOp.values()].includes(res.opResult.get(f) ?? f); }).map(retargetO).sort(codePointCompare);
      for (const o of oLocal) if (hosts.includes(retargetO(o))) host(s.path, retargetO(o), o, oToB.get(o));
      const haveOps = new Set(hosts.map((h) => opFolderOf(root, h)));
      for (const op of rec?.operations ?? []) {
        const r = resultOp.get(op) ?? op;
        if (haveOps.has(r)) continue;
        let pre: string; try { pre = pascal(decodeName(r)); } catch { pre = 'Op'; }
        host(s.path, `${root}/operations/${r}/schemas/${pre}${comp}.yaml`);
      }
      const why: PlacementMigration['reason'] = kindOfPath(root, s.path) === 'shared-error' ? 'status-class-change' : kindOfPath(root, s.path) === 'export' ? 'unused' : 'placement-change';
      migrate({ component: comp, reason: why, optional: false, from: { kind: 'copies', files: dest.get(s.path) ?? [] }, to: { kind: placementKind(root, s.path), files: [s.path] } });
      continue;
    }
    // new copies in operations that start to reach a component the tree holds as copies (linked to the group origin)
    for (const t of ts) host(t.path, translate(t.path));
  }

  // pinned extractions (object inline in the base) and new entities
  for (const t of plain) {
    const x = T0.extractions.get(t.path);
    if (x && B?.inputDoc && getAt(B.inputDoc, parsePointer(x.source)) !== undefined && t.op !== undefined && tb?.ops.has(t.op)) {
      inline.add(t.path);
      const parent = [...T0.files.values()].find((f) => f.path !== t.path && f.op === t.op && f.text.includes(`${posix.basename(t.path)}`));
      const parentDest = parent ? (dest.get(parent.path) ?? [])[0] : undefined;
      migrate({ component: x.name, reason: 'extraction', optional: true, from: { kind: 'inline', files: parentDest ? [parentDest] : [] }, to: { kind: 'extracted', files: [...(parentDest ? [parentDest] : []), translate(t.path)] } });
      continue;
    }
    host(t.path, translate(t.path));
  }

  // category moves of matched shared files (enum ↔ type, shared → exports, …)
  for (const [t, ds] of dest) {
    const tf = T0.get(t)!;
    if (ds.length !== 1 || isLocal(t, root) || tf.kind === 'root' || tf.kind === 'operation' || tf.kind === 'security-scheme') continue;
    const d = ds[0]!;
    if (isLocal(d, root) || posix.dirname(d) === posix.dirname(t)) continue;
    const b = provider.get(d)?.b;
    if (b && posix.dirname(b) === posix.dirname(t)) continue; // the tree moved it, not upstream
    migrate({ component: tf.comp ?? tf.name ?? t, reason: kindOfPath(root, t) === 'export' ? 'unused' : 'category-change', optional: false, from: { kind: placementKind(root, d), files: [d] }, to: { kind: placementKind(root, t), files: [t] } });
  }

  // 3. content with rewritten references
  const pick = (ds: string[], refOp: string | undefined): string => ds.find((d) => opFolderOf(root, d) === refOp) ?? [...ds].sort(codePointCompare)[0]!;
  const mapFor = (r: string) => {
    const refOp = opFolderOf(root, r);
    const map = (q: string): string | { inline: unknown } | undefined => {
      if (inline.has(q)) return { inline: rewriteRefs(T0.get(q)!.value, q, r, map) };
      const q2 = redirect.get(q) ?? q;
      const ds = dest.get(q2);
      return ds?.length ? pick(ds, refOp) : undefined;
    };
    return map;
  };
  const oResult = new Map<string, string>();
  for (const [r, p] of provider) if (p.o) oResult.set(p.o, r);
  const values = new Map<string, { value: unknown; links: Link[]; ctx: string }>();
  for (const [r, p] of [...provider].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const src = T0.get(p.src)!;
    const ctx = rootContextForKind(kindOfPath(root, r));
    const value = renameOperationIds(rewriteRefs(src.value, src.path, r, mapFor(r)), resultOp);
    let links: Link[];
    if (p.o) {
      links = [];
      for (const l of O.get(p.o)!.links) {
        const target = oResult.get(resolveRef(p.o, l.target));
        if (target) links.push({ kind: l.kind, target: relLink(r, target) });
      }
    } else {
      links = [];
      for (const l of src.links) {
        const ds = dest.get(redirect.get(resolveRef(src.path, l.target)) ?? resolveRef(src.path, l.target));
        if (ds?.length) links.push({ kind: l.kind, target: relLink(r, pick(ds, opFolderOf(root, r))) });
      }
    }
    values.set(r, { value, links, ctx });
  }

  // copy groups: members are the local results of one component without a shared host; origin = O's origin if kept
  const groups = new Map<string, string[]>();
  for (const [r, p] of provider) {
    const c = T0.get(p.src)!.comp;
    if (!c || c.startsWith('x:') || c.startsWith('promo:')) continue;
    groups.set(c, [...(groups.get(c) ?? []), r]);
  }
  for (const [, members] of groups) {
    if (members.some((m) => !isLocal(m, root))) continue;
    const ms = [...new Set(members)].sort(codePointCompare);
    for (const m of ms) values.get(m)!.links = values.get(m)!.links.filter((l) => l.kind !== 'copy' && l.kind !== 'copy-of');
    if (ms.length < 2) continue;
    const oOrigin = ms.find((m) => { const o = provider.get(m)!.o; return o && O.get(o)!.links.some((l) => l.kind === 'copy'); });
    const tOrigin = ms.find((m) => T0.get(provider.get(m)!.src)!.links.some((l) => l.kind === 'copy'));
    const origin = oOrigin ?? tOrigin ?? ms[0]!;
    for (const m of ms) {
      if (m === origin) values.get(m)!.links.push(...ms.filter((x) => x !== origin).map((x) => ({ kind: 'copy' as const, target: relLink(origin, x) })));
      else values.get(m)!.links.push({ kind: 'copy-of', target: relLink(m, origin) });
    }
  }

  for (const [r, p] of provider) {
    const v = values.get(r)!;
    res.files.set(r, { path: r, text: serializeValue(v.value, v.ctx, { links: v.links }), src: p.src, ...(p.o ? { o: p.o } : {}), ...(p.b ? { b: p.b } : {}) });
  }

  // split.names / split.operationIds entries for matched entities are ignored (HLD §3.3)
  for (const [k, v] of Object.entries(inp.names ?? {})) {
    for (const t of T0.files.values()) {
      if (t.name !== v) continue;
      const ds = dest.get(t.path) ?? [];
      const p = ds.map((d) => provider.get(d)).find((x) => x?.src === t.path && x.o);
      if (p?.o && O.get(p.o)!.name !== v) res.findings.push(makeFinding({ rule: 'SP-003', level: 'I', file: p.o, template: 'split-names-ignored', identityPath: `split.names/${k}`, text: `split.names entry ${k}: ${v} is ignored because the entity is matched to ${O.get(p.o)!.name}; rename a matched entity with apicli move --name.`, actual: { key: k, value: v }, expected: O.get(p.o)!.name }));
    }
  }
  for (const [k, v] of Object.entries(inp.operationIds ?? {})) {
    if (T0.ops.has(v) && resultOp.get(v) !== v) res.findings.push(makeFinding({ rule: 'SP-003', level: 'I', file: 'apispectree.yaml', template: 'split-operation-ids-ignored', identityPath: `split.operationIds/${k}`, text: `split.operationIds entry ${k}: ${v} is ignored because the operation is matched to ${resultOp.get(v)}.`, actual: { key: k, value: v } }));
  }
  return res;
}
