/**
 * Entity matching without an identity map (HLD §3.3 "Matching", DD §6.13.9; M-60). Track D3.
 *
 * Order: operations by operationId (folder), then route key, then content similarity ≥ 0.6 (the edit-pairing measure
 * `sim` of the merge engine); local schemas inside matched operations by upstream component (split-produced sides
 * only), file name, name without the `<Op>` prefix, position (identity path through which the operation or a matched
 * parent reaches the file), structural fingerprint; shared files and exports by component, name, fingerprint.
 * Confidence: exactly one candidate at or above the threshold and none within 0.1 of it; otherwise SP-004.
 */
import { canonicalJson, codePointCompare, isPlainObject, sha256 } from '../../util/canon.ts';
import { sim } from '../../merge/diff.ts';
import { refSites, resolveRef, SCHEMA_FILE_KINDS, SHARED_KINDS, stem, type SFile, type Side } from './side.ts';

export const MATCH_THRESHOLD = 0.6;
export const MATCH_MARGIN = 0.1;

export type MatchBy = 'id' | 'route' | 'similarity' | 'forced' | 'root' | 'component' | 'name' | 'stem' | 'position' | 'fingerprint' | 'path';
export interface Candidate { path: string; score: number }
export interface Ambiguity { label: string; stage: MatchBy; from: string; candidates: Candidate[] }

export interface SideMatch {
  label: string;
  /** operation folder of x → operation folder of y */
  ops: Map<string, string>;
  opBy: Map<string, MatchBy>;
  /** file of x → file of y (one to one) */
  files: Map<string, string>;
  by: Map<string, MatchBy>;
  score: Map<string, number>;
  ambiguous: Ambiguity[];
}

export interface MatchOptions {
  label: string;
  /** use the upstream component identity (both sides produced by split) */
  components?: boolean;
  /** `--match` pairs (either orientation) */
  forced?: [string, string][];
  /** decision 35: never pair two operations whose ids were both generated from the route by similarity */
  noSimilarityForGenerated?: boolean;
  /** only exact stages (id, route, component, name, path): used for entities new since the base */
  exactOnly?: boolean;
  /** restrict matching to these files of x / y (others are ignored) */
  onlyX?: Set<string>;
  onlyY?: Set<string>;
}

const ANNOT = new Set(['title', 'description', 'examples', 'example', '$comment', 'summary']);

/** Operation value with `$ref` names reduced to their stem (so a folder rename does not lower the similarity). */
function opForSim(f: SFile): unknown {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!isPlainObject(v)) return v;
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === '$ref' && typeof x === 'string') {
        const m = /^(.*\/)?([^/]+)\.yaml$/.exec(x);
        o[k] = m ? `${m[1] ?? ''}${stem(m[2]!, f.op)}.yaml` : x;
      } else o[k] = walk(x);
    }
    return o;
  };
  return walk(f.value);
}

/** Structural fingerprint for matching: annotations and `x-*` dropped; local references by stem, shared by name. */
export function structuralFingerprint(side: Side, f: SFile): string {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!isPlainObject(v)) return v;
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (k.startsWith('x-') || ANNOT.has(k)) continue;
      if (k === '$ref' && typeof x === 'string' && !x.startsWith('#')) {
        const t = side.get(resolveRef(f.path, x));
        o[k] = t ? (t.kind === 'local-schema' ? `L:${stem(t.name ?? '', t.op)}` : `S:${t.name ?? t.rel}`) : `U:${x}`;
        continue;
      }
      o[k] = walk(x);
    }
    return o;
  };
  return sha256(canonicalJson(walk(f.value)));
}

/** Accept a unique pairing among exact-key candidates; record ambiguities. */
function pairByKey(label: string, stage: MatchBy, xs: SFile[], ys: SFile[], keyX: (f: SFile) => string[], keyY: (f: SFile) => string[], add: (x: string, y: string, by: MatchBy, score: number) => void, amb: Ambiguity[], reportAmbiguity: boolean): void {
  const byKey = new Map<string, string[]>();
  for (const y of ys) for (const k of new Set(keyY(y))) byKey.set(k, [...(byKey.get(k) ?? []), y.path]);
  const cand = new Map<string, Set<string>>();
  const rev = new Map<string, Set<string>>();
  for (const x of xs) {
    const s = new Set<string>();
    for (const k of new Set(keyX(x))) for (const y of byKey.get(k) ?? []) s.add(y);
    if (!s.size) continue;
    cand.set(x.path, s);
    for (const y of s) { if (!rev.has(y)) rev.set(y, new Set()); rev.get(y)!.add(x.path); }
  }
  for (const [x, s] of [...cand].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const y = [...s][0]!;
    if (s.size === 1 && rev.get(y)!.size === 1) { add(x, y, stage, 1); continue; }
    if (reportAmbiguity) amb.push({ label, stage, from: x, candidates: [...s].sort(codePointCompare).map((p) => ({ path: p, score: 1 })) });
  }
}

export function matchSides(x0: Side, y0: Side, o: MatchOptions): SideMatch {
  const x = o.onlyX ? restrict(x0, o.onlyX) : x0;
  const y = o.onlyY ? restrict(y0, o.onlyY) : y0;
  const res: SideMatch = { label: o.label, ops: new Map(), opBy: new Map(), files: new Map(), by: new Map(), score: new Map(), ambiguous: [] };
  const usedY = new Set<string>();
  const add = (xp: string, yp: string, by: MatchBy, score: number) => {
    if (res.files.has(xp) || usedY.has(yp)) return;
    res.files.set(xp, yp); res.by.set(xp, by); res.score.set(xp, score); usedY.add(yp);
  };
  const usedOpY = new Set<string>();
  const addOp = (xo: string, yo: string, by: MatchBy) => { if (res.ops.has(xo) || usedOpY.has(yo)) return; res.ops.set(xo, yo); res.opBy.set(xo, by); usedOpY.add(yo); };

  // forced pairs (--match)
  for (const [a, b] of o.forced ?? []) {
    const [xp, yp] = x.get(a) && y.get(b) ? [a, b] : x.get(b) && y.get(a) ? [b, a] : [undefined, undefined];
    if (!xp || !yp) continue;
    add(xp, yp, 'forced', 1);
    const xf = x.get(xp)!, yf = y.get(yp)!;
    if (xf.kind === 'operation' && yf.kind === 'operation' && xf.op && yf.op) addOp(xf.op, yf.op, 'forced');
  }

  // 1. operations
  const xOps = [...x.ops.values()].sort((a, b) => codePointCompare(a.id, b.id));
  for (const op of xOps) if (y.ops.has(op.id) && !res.ops.has(op.id)) addOp(op.id, op.id, 'id');
  const routeIdx = (s: Side, used: (id: string) => boolean) => {
    const m = new Map<string, string[]>();
    for (const op of s.ops.values()) if (op.route && !used(op.id)) m.set(op.route, [...(m.get(op.route) ?? []), op.id]);
    return m;
  };
  const xr = routeIdx(x, (id) => res.ops.has(id));
  const yr = routeIdx(y, (id) => usedOpY.has(id));
  for (const [r, ids] of [...xr].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const yi = yr.get(r);
    if (ids.length === 1 && yi?.length === 1) addOp(ids[0]!, yi[0]!, 'route');
  }
  const xLeft = xOps.filter((op) => !res.ops.has(op.id) && op.file);
  const yLeft = [...y.ops.values()].filter((op) => !usedOpY.has(op.id) && op.file).sort((a, b) => codePointCompare(a.id, b.id));
  if (xLeft.length && yLeft.length && !o.exactOnly) {
    const scores = new Map<string, Candidate[]>();
    const rev = new Map<string, Candidate[]>();
    const valX = new Map(xLeft.map((op) => [op.id, opForSim(x.get(op.file!)!)]));
    const valY = new Map(yLeft.map((op) => [op.id, opForSim(y.get(op.file!)!)]));
    for (const a of xLeft) {
      for (const b of yLeft) {
        if (o.noSimilarityForGenerated && x.generated.has(a.id) && y.generated.has(b.id)) continue;
        const s = sim(valX.get(a.id), valY.get(b.id));
        if (s < MATCH_THRESHOLD) continue;
        scores.set(a.id, [...(scores.get(a.id) ?? []), { path: b.file!, score: s }]);
        rev.set(b.id, [...(rev.get(b.id) ?? []), { path: a.file!, score: s }]);
      }
    }
    for (const a of xLeft) {
      const c = (scores.get(a.id) ?? []).sort((p, q) => q.score - p.score || codePointCompare(p.path, q.path));
      if (!c.length) continue;
      const best = c[0]!;
      const bOp = y.get(best.path)!.op!;
      const r = (rev.get(bOp) ?? []).sort((p, q) => q.score - p.score);
      const confident = (c.length < 2 || c[1]!.score < best.score - MATCH_MARGIN) && (r.length < 2 || r[1]!.score < r[0]!.score - MATCH_MARGIN) && r[0]!.path === a.file;
      if (confident) { addOp(a.id, bOp, 'similarity'); res.score.set(a.file!, best.score); continue; }
      const round = (q: Candidate) => ({ path: q.path, score: Math.round(q.score * 1000) / 1000 });
      // report from the side that has several candidates (the base entity when two new entities compete for it)
      const amb: Ambiguity = c.length >= 2 && c[1]!.score >= best.score - MATCH_MARGIN
        ? { label: o.label, stage: 'similarity', from: a.file!, candidates: c.map(round) }
        : { label: o.label, stage: 'similarity', from: best.path, candidates: r.map(round) };
      if (!res.ambiguous.some((x) => x.from === amb.from && x.stage === 'similarity')) res.ambiguous.push(amb);
    }
  }

  // 2. files inside matched operations
  for (const [xo, yo] of [...res.ops].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const xs = x.ops.get(xo)!.files.map((p) => x.get(p)!);
    const ys = y.ops.get(yo)!.files.map((p) => y.get(p)!);
    const xOpF = xs.find((f) => f.kind === 'operation');
    const yOpF = ys.find((f) => f.kind === 'operation');
    if (xOpF && yOpF) add(xOpF.path, yOpF.path, res.opBy.get(xo)!, res.score.get(xOpF.path) ?? 1);
    const tail = (f: SFile) => f.rel.slice(`operations/${f.op}/`.length);
    const locX = () => xs.filter((f) => f.kind === 'local-schema' && !res.files.has(f.path));
    const locY = () => ys.filter((f) => f.kind === 'local-schema' && !usedY.has(f.path));
    // examples and other files by their path inside the folder
    pairByKey(o.label, 'path', xs.filter((f) => f.kind !== 'local-schema' && f.kind !== 'operation' && !res.files.has(f.path)), ys.filter((f) => f.kind !== 'local-schema' && f.kind !== 'operation' && !usedY.has(f.path)), (f) => [tail(f)], (f) => [tail(f)], add, res.ambiguous, false);
    if (o.components) pairByKey(o.label, 'component', locX(), locY(), (f) => f.comp ? [f.comp] : [], (f) => f.comp ? [f.comp] : [], add, res.ambiguous, false);
    pairByKey(o.label, 'name', locX(), locY(), (f) => [f.name ?? ''], (f) => [f.name ?? ''], add, res.ambiguous, false);
    pairByKey(o.label, 'stem', locX(), locY(), (f) => [stem(f.name ?? '', f.op)], (f) => [stem(f.name ?? '', f.op)], add, res.ambiguous, false);
    if (o.exactOnly) continue;
    // position, iterated so that children of newly matched parents can match
    for (let round = 0; round < 16; round++) {
      const before = res.files.size;
      const posX = positions(x, xs, (p) => res.files.get(p));
      const posY = positions(y, ys, (p) => p);
      pairByKey(o.label, 'position', locX(), locY(), (f) => posX.get(f.path) ?? [], (f) => posY.get(f.path) ?? [], add, res.ambiguous, false);
      if (res.files.size === before) break;
    }
    pairByKey(o.label, 'fingerprint', locX(), locY(), (f) => [structuralFingerprint(x, f)], (f) => [structuralFingerprint(y, f)], add, res.ambiguous, true);
  }

  // 3. root, shared files, exports, security schemes
  const xAll = [...x.files.values()];
  const yAll = [...y.files.values()];
  const xRoot = xAll.find((f) => f.kind === 'root');
  const yRoot = yAll.find((f) => f.kind === 'root');
  if (xRoot && yRoot) add(xRoot.path, yRoot.path, 'root', 1);
  const shX = () => xAll.filter((f) => SHARED_KINDS.has(f.kind) && !res.files.has(f.path));
  const shY = () => yAll.filter((f) => SHARED_KINDS.has(f.kind) && !usedY.has(f.path));
  const schemeKey = (f: SFile) => (f.kind === 'security-scheme' ? 'scheme:' : 'schema:');
  if (o.components) pairByKey(o.label, 'component', shX(), shY(), (f) => f.comp ? [f.comp] : [], (f) => f.comp ? [f.comp] : [], add, res.ambiguous, false);
  pairByKey(o.label, 'name', shX(), shY(), (f) => [schemeKey(f) + (f.name ?? '')], (f) => [schemeKey(f) + (f.name ?? '')], add, res.ambiguous, false);
  if (!o.exactOnly) pairByKey(o.label, 'fingerprint', shX().filter((f) => SCHEMA_FILE_KINDS.has(f.kind)), shY().filter((f) => SCHEMA_FILE_KINDS.has(f.kind)), (f) => [structuralFingerprint(x, f)], (f) => [structuralFingerprint(y, f)], add, res.ambiguous, true);
  // anything else by path
  pairByKey(o.label, 'path', xAll.filter((f) => !res.files.has(f.path) && f.op === undefined && !SHARED_KINDS.has(f.kind)), yAll.filter((f) => !usedY.has(f.path) && f.op === undefined && !SHARED_KINDS.has(f.kind)), (f) => [f.rel], (f) => [f.rel], add, res.ambiguous, false);
  return res;
}

/** A view of a side limited to some files (operations keep only those files). */
function restrict(s: Side, only: Set<string>): Side {
  const v = Object.create(Object.getPrototypeOf(s)) as Side;
  Object.assign(v, s);
  v.files = new Map([...s.files].filter(([p]) => only.has(p)));
  v.ops = new Map();
  for (const [id, op] of s.ops) {
    const files = op.files.filter((p) => only.has(p));
    if (files.length) v.ops.set(id, { ...op, files, ...(op.file && only.has(op.file) ? { file: op.file } : {}) });
  }
  for (const op of v.ops.values()) if (op.file && !only.has(op.file)) delete op.file;
  return v;
}

/**
 * Positions of local schema files: `OP|<identity path>` for a reference from `operation.yaml`, `F:<key>|<path>` for a
 * reference from another local schema whose key is known (`keyOf` maps a referencing file to its comparable key).
 */
function positions(side: Side, files: SFile[], keyOf: (p: string) => string | undefined): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of files) {
    if (r.kind !== 'operation' && r.kind !== 'local-schema') continue;
    const k = r.kind === 'operation' ? 'OP' : keyOf(r.path);
    if (!k) continue;
    for (const s of refSites(r.value, r.ctx)) {
      if (s.kind !== '$ref') continue;
      const t = resolveRef(r.path, s.raw);
      if (side.get(t)?.kind !== 'local-schema') continue;
      out.set(t, [...(out.get(t) ?? []), `${r.kind === 'operation' ? 'OP' : 'F:' + k}|${s.path}`]);
    }
  }
  return out;
}

/** SP-004 command for one candidate (HLD §3.3). */
export function matchCommand(from: string, to: string): string { return `apicli split --sync --match ${from}=${to}`; }
