/**
 * Change classifier (DD §6.8.4, M-23) and unclassified model diff. Track A2.
 *
 * Walks two effective models in parallel, descending only where hashes differ. Rules are ported from api-smart-diff 1.0.6
 * (OpenAPI 3.x rule set, `dist/index.mjs`: jsonSchema rules `nt()`/`br()`, OpenAPI rules `An()`/`Mn`) for the POC subset
 * (schema `type`, `enum`, `required`, `properties`, bounds, `format`, parameters, request bodies, responses, security),
 * plus the 3.1 rows of DD §6.8.4. api-smart-diff expresses a rule as `[add, remove, replace]` for requests and inverts
 * breaking/non-breaking for response schemas unless a response triple is given; the same convention is used here.
 * Anything not covered is `unclassified`. The final table is `CLASSIFICATION_TABLE` (also poc/E-11/classification-3.1.md).
 */
import { canonicalJson, codePointCompare } from '../util/canon.ts';
import { joinElement, joinKey } from '../oas/context.ts';
import { childOf, leafOf, materialize, pairScc, type FullModel, type MNode } from './model.ts';
import type { Change, ChangeClass, EffectiveModel, ModelEdit } from './types.ts';

type Dir = 'request' | 'response' | 'parameter' | 'none';
type Action = Change['action'];
const B: ChangeClass = 'breaking';
const N: ChangeClass = 'non-breaking';
const A: ChangeClass = 'annotation';
const U: ChangeClass = 'unclassified';

interface Rel { suffix: string; action: Action; before?: unknown; after?: unknown; class: ChangeClass; rule: string }

const inv = (c: ChangeClass): ChangeClass => (c === B ? N : c === N ? B : c);
/** Response-side semantics: data produced by the server (responses, response headers, callback requests). */
const isResp = (d: Dir) => d === 'response';
const byDir = (d: Dir, req: ChangeClass, resp?: ChangeClass): ChangeClass => (isResp(d) ? resp ?? inv(req) : req);

const val = (n: MNode | undefined): unknown => (n === undefined ? undefined : materialize(n, 8));
const num = (n: MNode | undefined): number | undefined => (n && n.t === 'leaf' && typeof n.v === 'number' ? n.v : undefined);
const leafVals = (n: MNode | undefined): unknown[] => {
  if (!n) return [];
  if (n.t === 'leaf') return n.v === undefined ? [] : [n.v];
  if (n.t === 'set' || n.t === 'seq') return n.items.map((x) => (x.t === 'leaf' ? x.v : x.hash));
  return [];
};
const keyOf = (v: unknown) => canonicalJson(v);

export interface ClassifyStats { schemaPairs: number; memoHits: number }
export const classifyStats: ClassifyStats = { schemaPairs: 0, memoHits: 0 };

/** The final classification table (request direction; response inverts unless stated). */
export const CLASSIFICATION_TABLE: { area: string; add: string; remove: string; replace: string; response: string; source: string }[] = [
  { area: 'operation', add: N, remove: B, replace: '-', response: '-', source: 'asd paths/*/* [S,I,q]' },
  { area: 'parameter', add: 'B if required and no schema default, else N', remove: B, replace: '-', response: '-', source: 'asd en' },
  { area: 'parameter.required', add: B, remove: N, replace: 'B if becomes true (N if schema default)', response: '-', source: 'asd Yr' },
  { area: 'path parameter name', add: '-', remove: '-', replace: N, response: '-', source: 'asd Xr' },
  { area: 'parameter.style / explode', add: 'A if default style else B', remove: 'A if default style else B', replace: B, response: '-', source: 'asd Gr, Qr' },
  { area: 'requestBody', add: N, remove: B, replace: B, response: '-', source: 'asd c2 [S,I,I]' },
  { area: 'requestBody.required / header.required', add: B, remove: N, replace: 'B if becomes true', response: 'same', source: 'asd [I,S,Xt]' },
  { area: 'media type (request or response content)', add: N, remove: B, replace: B, response: 'same', source: 'asd i2 [S,I,I]' },
  { area: 'response status', add: N, remove: B, replace: B, response: 'same', source: 'asd l2 [S,I,I]' },
  { area: 'response header', add: N, remove: B, replace: B, response: 'same', source: 'asd o2 [S,I,I]' },
  { area: 'security (effective requirement alternatives)', add: 'N (alternative added)', remove: 'B unless anonymous allowed', replace: 'B if scopes added, N if removed', response: '-', source: 'asd nn/tn/rn/an, simplified to alternative sets' },
  { area: 'security scheme definition', add: N, remove: B, replace: 'B (description: A)', response: '-', source: 'asd components.securitySchemes [I,S,I]; add changed to N' },
  { area: 'operationId', add: B, remove: B, replace: B, response: '-', source: 'HLD §5.1 (generated clients); asd: annotation' },
  { area: 'summary, description, title, tags, externalDocs, servers, info, examples, example, $comment', add: A, remove: A, replace: A, response: A, source: 'asd D' },
  { area: 'deprecated', add: A, remove: A, replace: A, response: A, source: 'asd "deprecated" class, mapped to annotation' },
  { area: 'schema type (member, incl. "null")', add: N, remove: B, replace: 'as member added + member removed (string → integer: B both directions)', response: 'inverted: add B, remove N', source: 'asd /type/* [S,I,I]; DD §6.8.4 type arrays; asd scalar replace inverted to N in responses (not ported)' },
  { area: 'schema type (keyword)', add: B, remove: N, replace: 'per member', response: 'inverted', source: 'asd /type [I,S,I]; asd infers a missing type from other keywords (not ported)' },
  { area: 'nullable (3.0)', add: 'N if true', remove: 'B if was true', replace: 'N if becomes true', response: 'inverted', source: 'reconciled with type "null" (asd: rr, breaking if true)' },
  { area: 'enum (value)', add: N, remove: B, replace: '-', response: 'inverted', source: 'asd /enum/* [S,I,I]' },
  { area: 'enum (keyword)', add: B, remove: N, replace: 'per value', response: 'inverted', source: 'asd adds [] then per value (gives N); corrected to B' },
  { area: 'const', add: B, remove: N, replace: B, response: 'add N, remove B, replace B', source: 'DD §6.8.4; asd [I,S,I] inverted' },
  { area: 'required (name)', add: 'B unless property default', remove: N, replace: '-', response: 'add N, remove B (default irrelevant)', source: 'asd ar (asd inverts the default exception too)' },
  { area: 'properties (name)', add: 'B if required without default, else N', remove: N, replace: 'recurse', response: 'add N, remove B if was required else N', source: 'asd sr (6-tuple)' },
  { area: 'properties order', add: '-', remove: '-', replace: 'reorder: A', response: A, source: 'protected order, no validation effect' },
  { area: 'maximum, maxLength, maxItems, maxProperties, exclusiveMaximum (numeric)', add: B, remove: N, replace: 'B if decreased else N', response: 'inverted', source: 'asd Zt; DD exclusive bounds' },
  { area: 'minimum, minLength, minItems, minProperties, exclusiveMinimum (numeric)', add: B, remove: N, replace: 'B if increased else N', response: 'inverted', source: 'asd er; DD exclusive bounds' },
  { area: 'exclusiveMinimum/Maximum (boolean, 3.0)', add: 'B if true', remove: N, replace: 'B if becomes true', response: 'inverted', source: 'asd tr' },
  { area: 'multipleOf', add: B, remove: N, replace: 'N if old multiple of new else B', response: 'inverted', source: 'asd nr' },
  { area: 'uniqueItems, readOnly, writeOnly', add: 'B if true', remove: N, replace: 'B if becomes true', response: 'inverted', source: 'asd rr' },
  { area: 'pattern, format', add: B, remove: N, replace: 'B both directions (a different value set, like a type replace)', response: 'add N, remove B, replace B', source: 'asd [I,S,I]; replace not inverted (api-smart-diff 2.x agrees)' },
  { area: 'default', add: N, remove: B, replace: B, response: 'inverted', source: 'asd [S,I,I]' },
  { area: 'oneOf/anyOf member', add: N, remove: B, replace: 'recurse', response: 'inverted', source: 'asd [S,I,I]' },
  { area: 'allOf member', add: B, remove: B, replace: 'recurse', response: 'inverted (N)', source: 'asd T' },
  { area: 'prefixItems (end)', add: B, remove: B, replace: 'recurse at position', response: 'inverted (N)', source: 'DD §6.8.4; asd items[] T' },
  { area: 'dependentRequired, dependentSchemas (entry or name)', add: B, remove: N, replace: 'per entry', response: 'inverted', source: 'DD §6.8.4' },
  { area: 'unevaluatedProperties: false', add: B, remove: N, replace: 'B if becomes false', response: 'inverted', source: 'DD §6.8.4' },
  { area: 'contentEncoding, contentMediaType', add: B, remove: B, replace: B, response: B, source: 'DD §6.8.4' },
  { area: 'items, additionalProperties, $ref-with-siblings (both present)', add: U, remove: U, replace: 'recurse', response: '-', source: 'structure only' },
  { area: 'anything else (propertyNames, patternProperties, not, if/then/else, contains, discriminator, x-*, links, ...)', add: U, remove: U, replace: U, response: U, source: 'DD §6.8.4 default' },
];

// ---------------------------------------------------------------------------------------------------------------------
// schema rules

const ANNOTATION = new Set(['title', 'description', '$comment', 'examples', 'example', 'externalDocs', 'xml']);
const MAX = new Set(['maximum', 'maxLength', 'maxItems', 'maxProperties', 'exclusiveMaximum']);
const MIN = new Set(['minimum', 'minLength', 'minItems', 'minProperties', 'exclusiveMinimum']);
const BOOL_TRUE_TIGHTENS = new Set(['uniqueItems', 'readOnly', 'writeOnly']);

const memo = new Map<string, Rel[]>();
/** Current pair of SCC tables (cycle leaves are compared by paired target member). */
let cyc: { key: string; map: Map<number, number> } | undefined;

function schemaPair(b: MNode | undefined, a: MNode | undefined, d: Dir): Rel[] {
  if (!b || !a || b.hash === a.hash) return [];
  const key = `${b.hash}|${a.hash}|${isResp(d) ? 'r' : 'q'}${cyc ? '|' + cyc.key : ''}`;
  const hit = memo.get(key);
  if (hit) { classifyStats.memoHits++; return hit; }
  classifyStats.schemaPairs++;
  const out = schemaPairUncached(b, a, d);
  memo.set(key, out);
  return out;
}

function prefix(rels: Rel[], seg: string): Rel[] {
  return rels.map((r) => ({ ...r, suffix: r.suffix === '' ? seg : `${seg}/${r.suffix}` }));
}
const esc = (k: string) => joinKey('', k);

function typeSet(n: MNode | undefined): Set<string> | undefined {
  if (!n) return undefined;
  const s = new Set(leafVals(n).map(String));
  return s;
}

function schemaPairUncached(b: MNode, a: MNode, d: Dir): Rel[] {
  if (b.scc && a.scc) {
    // cycle members: own content, then the other members of the canonical SCC table (reached through `$cycle` leaves),
    // paired by definition pointer so a renumbering of the table is not reported as a change
    const bs = b.scc, as = a.scc;
    const saved = cyc;
    cyc = { key: `${b.hash}|${a.hash}`, map: pairScc(bs, as) };
    const out = [...schemaPair(bs.members[bs.index], as.members[as.index], d)];
    const seen = new Set<number>([as.index]);
    for (let k = 0; k < bs.members.length; k++) {
      if (k === bs.index) continue;
      const j = cyc.map.get(k);
      if (j === undefined) { out.push({ suffix: `$cycle[i:${k}]`, action: 'remove', before: val(bs.members[k]), class: U, rule: 'cycle-member' }); continue; }
      seen.add(j);
      out.push(...prefix(schemaPair(bs.members[k], as.members[j], d), `$cycle[i:${k}]`));
    }
    as.members.forEach((m, j) => { if (!seen.has(j)) out.push({ suffix: `$cycle[i:${j}]`, action: 'add', after: val(m), class: U, rule: 'cycle-member' }); });
    cyc = saved;
    return out;
  }
  if (b.t === 'cycle' && a.t === 'cycle') {
    return cyc && cyc.map.get(b.n) === a.n ? [] : [{ suffix: '', action: 'replace', before: val(b), after: val(a), class: U, rule: 'cycle-target' }];
  }
  if ((b.t !== 'map' && b.t !== 'omap') || (a.t !== 'map' && a.t !== 'omap')) {
    return [{ suffix: '', action: 'replace', before: val(b), after: val(a), class: U, rule: 'schema-shape' }];
  }
  const out: Rel[] = [];
  const bm = new Map(b.e);
  const am = new Map(a.e);
  const keys = [...new Set([...bm.keys(), ...am.keys()])].sort(codePointCompare);
  for (const k of keys) {
    const bk = bm.get(k);
    const ak = am.get(k);
    if (bk && ak && bk.hash === ak.hash) continue;
    const action: Action = !bk ? 'add' : !ak ? 'remove' : 'replace';
    const s = esc(k);
    const push = (c: ChangeClass, rule: string, extra: Partial<Rel> = {}) => out.push({ suffix: s, action, before: val(bk), after: val(ak), class: c, rule, ...extra });
    if (ANNOTATION.has(k)) { push(A, 'annotation'); continue; }
    if (k === 'deprecated') { push(A, 'deprecated'); continue; }
    if (MAX.has(k) || MIN.has(k)) {
      const bv = bk && bk.t === 'leaf' ? bk.v : undefined;
      const av = ak && ak.t === 'leaf' ? ak.v : undefined;
      if (typeof bv === 'boolean' || typeof av === 'boolean') {
        // 3.0 boolean exclusive bounds
        push(byDir(d, action === 'remove' ? N : av === true ? B : N), 'exclusive-boolean');
        continue;
      }
      const isMax = MAX.has(k);
      let c: ChangeClass;
      if (action === 'add') c = B;
      else if (action === 'remove') c = N;
      else { const x = num(bk)!, y = num(ak)!; c = isMax ? (y < x ? B : N) : (y > x ? B : N); }
      push(byDir(d, c), isMax ? 'max-bound' : 'min-bound');
      continue;
    }
    if (k === 'multipleOf') {
      const x = num(bk), y = num(ak);
      push(byDir(d, action === 'add' ? B : action === 'remove' ? N : x !== undefined && y !== undefined && x % y === 0 ? N : B), 'multipleOf');
      continue;
    }
    if (BOOL_TRUE_TIGHTENS.has(k)) { push(byDir(d, action === 'remove' ? N : leafOf(a, k) === true ? B : N), k); continue; }
    if (k === 'nullable') {
      const widened = action !== 'remove' && leafOf(a, k) === true;
      const narrowed = (action === 'remove' && leafOf(b, k) === true) || (action === 'replace' && leafOf(a, k) !== true);
      push(byDir(d, widened ? N : narrowed ? B : N), 'nullable');
      continue;
    }
    if (k === 'pattern' || k === 'format') { push(byDir(d, action === 'remove' ? N : B, action === 'replace' ? B : undefined), k); continue; }
    if (k === 'default') { push(byDir(d, action === 'add' ? N : B), 'default'); continue; }
    if (k === 'const') { push(isResp(d) ? (action === 'add' ? N : B) : (action === 'remove' ? N : B), 'const'); continue; }
    if (k === 'contentEncoding' || k === 'contentMediaType') { push(B, k); continue; }
    if (k === 'type') {
      if (action !== 'replace') { push(byDir(d, action === 'add' ? B : N), 'type-keyword'); continue; }
      const bs = typeSet(bk)!, as = typeSet(ak)!;
      for (const t of [...as].filter((x) => !bs.has(x)).sort(codePointCompare)) out.push({ suffix: joinElement(s, `v:${keyOf(t)}`), action: 'add', after: t, class: byDir(d, N), rule: 'type-member' });
      for (const t of [...bs].filter((x) => !as.has(x)).sort(codePointCompare)) out.push({ suffix: joinElement(s, `v:${keyOf(t)}`), action: 'remove', before: t, class: byDir(d, B), rule: 'type-member' });
      if (bs.size === as.size && [...bs].every((x) => as.has(x))) push(A, 'type-form');
      continue;
    }
    if (k === 'enum') {
      if (action !== 'replace') { push(byDir(d, action === 'add' ? B : N), 'enum-keyword'); continue; }
      const bv = leafVals(bk).map(keyOf), av = leafVals(ak).map(keyOf);
      const bs = new Set(bv), as = new Set(av);
      let any = false;
      for (const v of av.filter((x) => !bs.has(x))) { any = true; out.push({ suffix: joinElement(s, `v:${v}`), action: 'add', after: JSON.parse(v), class: byDir(d, N), rule: 'enum-value' }); }
      for (const v of bv.filter((x) => !as.has(x))) { any = true; out.push({ suffix: joinElement(s, `v:${v}`), action: 'remove', before: JSON.parse(v), class: byDir(d, B), rule: 'enum-value' }); }
      if (!any) push(A, 'enum-order');
      continue;
    }
    if (k === 'required') {
      const bs = new Set(leafVals(bk).map(String)), as = new Set(leafVals(ak).map(String));
      const props = childOf(a, 'properties');
      for (const n of [...as].filter((x) => !bs.has(x)).sort(codePointCompare)) {
        const hasDefault = childOf(childOf(props, n), 'default') !== undefined;
        out.push({ suffix: joinElement(s, `v:${keyOf(n)}`), action: 'add', after: n, class: isResp(d) ? N : hasDefault ? N : B, rule: 'required' });
      }
      for (const n of [...bs].filter((x) => !as.has(x)).sort(codePointCompare)) out.push({ suffix: joinElement(s, `v:${keyOf(n)}`), action: 'remove', before: n, class: isResp(d) ? B : N, rule: 'required' });
      continue;
    }
    if (k === 'properties') {
      const bp = bk && (bk.t === 'omap' || bk.t === 'map') ? bk.e : [];
      const ap = ak && (ak.t === 'omap' || ak.t === 'map') ? ak.e : [];
      const bpm = new Map(bp), apm = new Map(ap);
      const breq = new Set(leafVals(childOf(b, 'required')).map(String)), areq = new Set(leafVals(childOf(a, 'required')).map(String));
      for (const [pn, pa] of ap) {
        const pb = bpm.get(pn);
        const ps = `${s}/${esc(pn)}`;
        if (!pb) {
          const c = isResp(d) ? N : areq.has(pn) && childOf(pa, 'default') === undefined ? B : N;
          out.push({ suffix: ps, action: 'add', after: val(pa), class: c, rule: 'property' });
        } else out.push(...prefix(schemaPair(pb, pa, d), ps));
      }
      for (const [pn, pb] of bp) {
        if (apm.has(pn)) continue;
        const c = isResp(d) ? (breq.has(pn) ? B : N) : N;
        out.push({ suffix: `${s}/${esc(pn)}`, action: 'remove', before: val(pb), class: c, rule: 'property' });
      }
      const common = (x: [string, MNode][], y: Map<string, MNode>) => x.map((e) => e[0]).filter((n) => y.has(n));
      if (common(bp, apm).join('\u0000') !== common(ap, bpm).join('\u0000')) out.push({ suffix: s, action: 'reorder', before: bp.map((e) => e[0]), after: ap.map((e) => e[0]), class: A, rule: 'properties-order' });
      continue;
    }
    if (k === 'oneOf' || k === 'anyOf' || k === 'allOf' || k === 'prefixItems') {
      if (action !== 'replace') { push(U, `${k}-keyword`); continue; }
      const bi = bk!.t === 'seq' ? bk!.items : [], ai = ak!.t === 'seq' ? ak!.items : [];
      if (k === 'prefixItems') {
        for (let i = 0; i < Math.max(bi.length, ai.length); i++) {
          const x = bi[i], y = ai[i];
          const es = joinElement(s, `i:${i}`);
          if (x && y) out.push(...prefix(schemaPair(x, y, d), es));
          else out.push({ suffix: es, action: x ? 'remove' : 'add', before: val(x), after: val(y), class: byDir(d, B), rule: 'prefixItems-end' });
        }
        continue;
      }
      const ah = new Set(ai.map((x) => x.hash)), bh = new Set(bi.map((x) => x.hash));
      const onlyB = bi.filter((x) => !ah.has(x.hash)), onlyA = ai.filter((x) => !bh.has(x.hash));
      const n = Math.min(onlyB.length, onlyA.length);
      for (let i = 0; i < n; i++) out.push(...prefix(schemaPair(onlyB[i], onlyA[i], d), joinElement(s, `i:${bi.indexOf(onlyB[i]!)}`)));
      const cAdd = k === 'allOf' ? B : N, cRem = B;
      for (const x of onlyA.slice(n)) out.push({ suffix: joinElement(s, `i:${ai.indexOf(x)}`), action: 'add', after: val(x), class: byDir(d, cAdd), rule: `${k}-member` });
      for (const x of onlyB.slice(n)) out.push({ suffix: joinElement(s, `i:${bi.indexOf(x)}`), action: 'remove', before: val(x), class: byDir(d, cRem), rule: `${k}-member` });
      if (!onlyA.length && !onlyB.length) push(A, `${k}-order`);
      continue;
    }
    if (k === 'dependentRequired' || k === 'dependentSchemas') {
      const be = bk && (bk.t === 'map' || bk.t === 'omap') ? new Map(bk.e) : new Map<string, MNode>();
      const ae = ak && (ak.t === 'map' || ak.t === 'omap') ? new Map(ak.e) : new Map<string, MNode>();
      for (const pn of [...new Set([...be.keys(), ...ae.keys()])].sort(codePointCompare)) {
        const x = be.get(pn), y = ae.get(pn);
        const ps = `${s}/${esc(pn)}`;
        if (x && y && x.hash === y.hash) continue;
        if (!x || !y) { out.push({ suffix: ps, action: x ? 'remove' : 'add', before: val(x), after: val(y), class: byDir(d, x ? N : B), rule: k }); continue; }
        if (k === 'dependentSchemas') { out.push(...prefix(schemaPair(x, y, d), ps)); continue; }
        const xs = new Set(leafVals(x).map(String)), ys = new Set(leafVals(y).map(String));
        for (const nm of [...ys].filter((z) => !xs.has(z))) out.push({ suffix: joinElement(ps, `v:${keyOf(nm)}`), action: 'add', after: nm, class: byDir(d, B), rule: k });
        for (const nm of [...xs].filter((z) => !ys.has(z))) out.push({ suffix: joinElement(ps, `v:${keyOf(nm)}`), action: 'remove', before: nm, class: byDir(d, N), rule: k });
      }
      continue;
    }
    if (k === 'unevaluatedProperties') {
      const bf = bk?.t === 'leaf' && bk.v === false, af = ak?.t === 'leaf' && ak.v === false;
      if ((bk && bk.t !== 'leaf') || (ak && ak.t !== 'leaf')) {
        if (bk && ak && bk.t !== 'leaf' && ak.t !== 'leaf') out.push(...prefix(schemaPair(bk, ak, d), s));
        else push(U, k);
        continue;
      }
      push(byDir(d, af && !bf ? B : N), k);
      continue;
    }
    if (k === 'items' || k === 'additionalProperties' || k === '$ref') {
      if (bk && ak && (bk.t === 'map' || bk.t === 'omap' || bk.t === 'cycle') && (ak.t === 'map' || ak.t === 'omap' || ak.t === 'cycle')) out.push(...prefix(schemaPair(bk, ak, d), s));
      else push(U, k);
      continue;
    }
    push(U, 'uncovered');
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// OpenAPI structure

class Walker {
  out: Change[] = [];
  constructor(readonly route: string) {}
  emit(path: string, action: Action, b: MNode | undefined, a: MNode | undefined, cls: ChangeClass, rule: string, dir: Dir) {
    this.out.push({ identityPath: path, operation: this.route, direction: dir, action, before: val(b), after: val(a), class: cls, rule });
  }
  schema(b: MNode | undefined, a: MNode | undefined, path: string, dir: Dir) {
    for (const r of schemaPair(b, a, dir)) {
      this.out.push({ identityPath: r.suffix === '' ? path : `${path}/${r.suffix}`, operation: this.route, direction: dir, action: r.action, before: r.before, after: r.after, class: r.class, rule: r.rule });
    }
  }
  /** Generic map diff with a per-key handler. */
  keys(b: MNode, a: MNode, path: string, handle: (k: string, bk: MNode | undefined, ak: MNode | undefined, action: Action, p: string) => void) {
    const bm = new Map(b.t === 'map' || b.t === 'omap' ? b.e : []);
    const am = new Map(a.t === 'map' || a.t === 'omap' ? a.e : []);
    for (const k of [...new Set([...bm.keys(), ...am.keys()])].sort(codePointCompare)) {
      const bk = bm.get(k), ak = am.get(k);
      if (bk && ak && bk.hash === ak.hash) continue;
      handle(k, bk, ak, !bk ? 'add' : !ak ? 'remove' : 'replace', joinKey(path, k));
    }
  }
  annotationOr(k: string, bk: MNode | undefined, ak: MNode | undefined, action: Action, p: string, dir: Dir): boolean {
    if (['summary', 'description', 'tags', 'externalDocs', 'servers', 'example', 'examples'].includes(k)) { this.emit(p, action, bk, ak, A, 'annotation', dir); return true; }
    if (k === 'deprecated') { this.emit(p, action, bk, ak, A, 'deprecated', dir); return true; }
    return false;
  }
  operation(b: MNode, a: MNode, path: string, inCallback: boolean) {
    const reqDir: Dir = inCallback ? 'response' : 'request';
    const respDir: Dir = inCallback ? 'request' : 'response';
    const paramDir: Dir = inCallback ? 'response' : 'parameter';
    this.keys(b, a, path, (k, bk, ak, action, p) => {
      if (k === 'security') return; // effective security is classified from the facts
      if (this.annotationOr(k, bk, ak, action, p, 'none')) return;
      if (k === 'operationId') return this.emit(p, action, bk, ak, B, 'operationId', 'none');
      if (k === 'parameters') return this.parameters(bk, ak, p, paramDir);
      if (k === 'requestBody') {
        if (!bk || !ak) return this.emit(p, action, bk, ak, action === 'add' ? N : B, 'requestBody', reqDir);
        return this.requestBody(bk, ak, p, reqDir);
      }
      if (k === 'responses' && bk && ak) return this.responses(bk, ak, p, respDir);
      if (k === 'callbacks' && bk && ak) {
        return this.keys(bk, ak, p, (cn, cb, ca, ac, cp) => {
          if (!cb || !ca) return this.emit(cp, ac, cb, ca, U, 'callback', 'none');
          this.keys(cb, ca, cp, (expr, eb, ea, ae, ep) => {
            if (!eb || !ea) return this.emit(ep, ae, eb, ea, U, 'callback-path', 'none');
            this.keys(eb, ea, ep, (m, mb, ma, am, mp) => {
              if (/^(get|put|post|delete|options|head|patch|trace)$/.test(m)) {
                if (!mb || !ma) return this.emit(mp, am, mb, ma, am === 'add' ? N : B, 'callback-operation', 'none');
                return this.operation(mb, ma, mp, !inCallback);
              }
              if (!this.annotationOr(m, mb, ma, am, mp, 'none')) this.emit(mp, am, mb, ma, U, 'uncovered', 'none');
            });
          });
        });
      }
      this.emit(p, action, bk, ak, U, 'uncovered', 'none');
    });
  }
  parameters(b: MNode | undefined, a: MNode | undefined, path: string, dir: Dir) {
    const items = (n: MNode | undefined) => (n && (n.t === 'set' || n.t === 'seq') ? n.items : []);
    const id = (p: MNode) => `${String(leafOf(p, 'in'))}:${String(leafOf(p, 'name'))}`;
    const bm = new Map(items(b).map((p) => [id(p), p]));
    const am = new Map(items(a).map((p) => [id(p), p]));
    const pairs: [string, MNode | undefined, MNode | undefined][] = [];
    for (const [k, p] of bm) pairs.push([k, p, am.get(k)]);
    for (const [k, p] of am) if (!bm.has(k)) pairs.push([k, undefined, p]);
    // path parameters renamed (names are erased in the route key): pair unmatched ones in order
    const ub = pairs.filter((x) => x[1] && !x[2] && x[0].startsWith('path:'));
    const ua = pairs.filter((x) => !x[1] && x[2] && x[0].startsWith('path:'));
    if (ub.length && ub.length === ua.length) {
      for (let i = 0; i < ub.length; i++) {
        const pb = ub[i]![1]!, pa = ua[i]![2]!;
        this.emit(joinElement(path, ua[i]![0]), 'replace', childOf(pb, 'name'), childOf(pa, 'name'), N, 'path-parameter-name', dir);
        pairs.splice(pairs.indexOf(ub[i]!), 1, [ua[i]![0], pb, pa]);
        pairs.splice(pairs.indexOf(ua[i]!), 1);
      }
    }
    for (const [k, pb, pa] of pairs.sort((x, y) => codePointCompare(x[0], y[0]))) {
      const p = joinElement(path, k);
      if (pb && pa && pb.hash === pa.hash) continue;
      if (!pb) {
        const req = leafOf(pa, 'required') === true && childOf(childOf(pa, 'schema'), 'default') === undefined;
        this.emit(p, 'add', pb, pa, req ? B : N, 'parameter', dir);
        continue;
      }
      if (!pa) { this.emit(p, 'remove', pb, pa, B, 'parameter', dir); continue; }
      this.keys(pb, pa, p, (f, fb, fa, action, fp) => {
        if (f === 'name' || f === 'in') return;
        if (this.annotationOr(f, fb, fa, action, fp, dir)) return;
        if (f === 'required') {
          const hasDefault = childOf(childOf(pa, 'schema'), 'default') !== undefined;
          const c = action === 'add' ? B : action === 'remove' ? N : hasDefault ? N : leafOf(pa, 'required') === true ? B : N;
          return this.emit(fp, action, fb, fa, c, 'parameter-required', dir);
        }
        if (f === 'schema') return fb && fa ? this.schema(fb, fa, fp, dir) : this.emit(fp, action, fb, fa, U, 'parameter-schema', dir);
        if (f === 'style') {
          const c = action === 'add' ? (leafOf(pa, 'style') === 'form' ? A : B) : action === 'remove' ? (leafOf(pb, 'style') === 'form' ? A : B) : B;
          return this.emit(fp, action, fb, fa, c, 'parameter-style', dir);
        }
        if (f === 'explode') return this.emit(fp, action, fb, fa, action === 'replace' ? B : A, 'parameter-explode', dir);
        if (f === 'content' && fb && fa) return this.content(fb, fa, fp, dir);
        this.emit(fp, action, fb, fa, U, 'uncovered', dir);
      });
    }
  }
  requestBody(b: MNode, a: MNode, path: string, dir: Dir) {
    this.keys(b, a, path, (k, bk, ak, action, p) => {
      if (this.annotationOr(k, bk, ak, action, p, dir)) return;
      if (k === 'required') return this.emit(p, action, bk, ak, action === 'add' ? B : action === 'remove' ? N : leafOf(a, 'required') === true ? B : N, 'requestBody-required', dir);
      if (k === 'content' && bk && ak) return this.content(bk, ak, p, dir);
      this.emit(p, action, bk, ak, U, 'uncovered', dir);
    });
  }
  content(b: MNode, a: MNode, path: string, dir: Dir) {
    this.keys(b, a, path, (mt, mb, ma, action, p) => {
      if (!mb || !ma) return this.emit(p, action, mb, ma, action === 'add' ? N : B, 'media-type', dir);
      this.keys(mb, ma, p, (k, bk, ak, ac, kp) => {
        if (this.annotationOr(k, bk, ak, ac, kp, dir)) return;
        if (k === 'schema') return bk && ak ? this.schema(bk, ak, kp, dir) : this.emit(kp, ac, bk, ak, U, 'media-type-schema', dir);
        if (k === 'encoding') return this.emit(kp, ac, bk, ak, ac === 'add' ? B : ac === 'remove' ? N : B, 'encoding', dir);
        this.emit(kp, ac, bk, ak, U, 'uncovered', dir);
      });
    });
  }
  responses(b: MNode, a: MNode, path: string, dir: Dir) {
    this.keys(b, a, path, (st, rb, ra, action, p) => {
      if (st.startsWith('x-')) return this.emit(p, action, rb, ra, U, 'uncovered', dir);
      if (!rb || !ra) return this.emit(p, action, rb, ra, action === 'add' ? N : B, 'response', dir);
      this.keys(rb, ra, p, (k, bk, ak, ac, kp) => {
        if (this.annotationOr(k, bk, ak, ac, kp, dir)) return;
        if (k === 'content' && bk && ak) return this.content(bk, ak, kp, dir);
        if (k === 'content') return this.emit(kp, ac, bk, ak, ac === 'add' ? N : B, 'media-type', dir);
        if (k === 'headers') {
          if (!bk || !ak) return this.emit(kp, ac, bk, ak, ac === 'add' ? N : B, 'response-header', dir);
          return this.keys(bk, ak, kp, (hn, hb, ha, ha2, hp) => {
            if (!hb || !ha) return this.emit(hp, ha2, hb, ha, ha2 === 'add' ? N : B, 'response-header', dir);
            this.keys(hb, ha, hp, (f, fb, fa, fa2, fp) => {
              if (this.annotationOr(f, fb, fa, fa2, fp, dir)) return;
              if (f === 'required') return this.emit(fp, fa2, fb, fa, fa2 === 'add' ? B : fa2 === 'remove' ? N : leafOf(ha, 'required') === true ? B : N, 'header-required', dir);
              if (f === 'schema' && fb && fa) return this.schema(fb, fa, fp, dir);
              this.emit(fp, fa2, fb, fa, U, 'uncovered', dir);
            });
          });
        }
        this.emit(kp, ac, bk, ak, U, 'uncovered', dir);
      });
    });
  }
}

function securityChanges(before: EffectiveModel, after: EffectiveModel, route: string): Change[] {
  const b = before.security.find((s) => s.scope === route)?.requirements;
  const a = after.security.find((s) => s.scope === route)?.requirements;
  if (!b || !a || b.join('|') === a.join('|')) return [];
  const bs = new Set(b), as = new Set(a);
  const removed = b.filter((x) => !as.has(x)), added = a.filter((x) => !bs.has(x));
  const anonymous = as.has('{}') || a.length === 0;
  const scopes = (r: string) => new Map(r.split('+').map((p) => { const m = /^(.*)\[(.*)\]$/.exec(p); return [m ? m[1]! : p, new Set(m && m[2] ? m[2].split(',') : [])] as [string, Set<string>]; }));
  let cls: ChangeClass = N;
  if (removed.length && !anonymous) {
    // a removed alternative is compatible only when an added one needs the same schemes with fewer scopes
    const covered = removed.every((r) => added.some((x) => { const rs = scopes(r), xs = scopes(x); return [...xs].every(([k, v]) => rs.has(k) && [...v].every((s) => rs.get(k)!.has(s))); }));
    cls = covered ? N : B;
  }
  return [{ identityPath: `${route}/security`, operation: route, direction: 'none', action: 'replace', before: b, after: a, class: cls, rule: 'security' }];
}

/** Classify the differences between two models (DD §6.8.4). */
export function classifyChanges(before: EffectiveModel, after: EffectiveModel): Change[] {
  const out: Change[] = [];
  const keys = [...new Set([...before.operations.keys(), ...after.operations.keys()])].sort(codePointCompare);
  for (const k of keys) {
    const b = before.operations.get(k), a = after.operations.get(k);
    if (!b || !a) {
      out.push({ identityPath: k, operation: k, direction: 'none', action: b ? 'remove' : 'add', before: b ? val(b.node as MNode) : undefined, after: a ? val(a.node as MNode) : undefined, class: b ? B : N, rule: 'operation' });
      continue;
    }
    if (b.hash !== a.hash) {
      const w = new Walker(k);
      w.operation(b.node as MNode, a.node as MNode, k, false);
      out.push(...w.out);
    }
    out.push(...securityChanges(before, after, k));
  }
  // root document
  if (before.root.hash !== after.root.hash) {
    const w = new Walker('');
    w.keys(before.root.node as MNode, after.root.node as MNode, '#root', (k, bk, ak, action, p) => {
      if (k === 'security') return;
      const annotation = ['info', 'servers', 'tags', 'externalDocs', 'openapi', 'jsonSchemaDialect', '~paths', '~webhooks'].includes(k);
      w.emit(p, action, bk, ak, annotation ? A : U, annotation ? 'annotation' : 'uncovered', 'none');
    });
    out.push(...w.out.map((c) => { const { operation: _o, ...rest } = c; return rest; }));
  }
  // security scheme definitions
  const bs = (before as Partial<FullModel>).schemes, as = (after as Partial<FullModel>).schemes;
  if (bs && as) {
    for (const n of [...new Set([...bs.keys(), ...as.keys()])].sort(codePointCompare)) {
      const x = bs.get(n), y = as.get(n);
      if (x && y && x.hash === y.hash) continue;
      const p = `components/securitySchemes/${n}`;
      if (!x || !y) { out.push({ identityPath: p, direction: 'none', action: x ? 'remove' : 'add', before: x && val(x.node as MNode), after: y && val(y.node as MNode), class: x ? B : N, rule: 'security-scheme' }); continue; }
      const w = new Walker('');
      w.keys(x.node as MNode, y.node as MNode, p, (k, bk, ak, action, kp) => w.emit(kp, action, bk, ak, k === 'description' ? A : B, 'security-scheme', 'none'));
      out.push(...w.out.map((c) => { const { operation: _o, ...rest } = c; return rest; }));
    }
  }
  return out;
}

/** Reset the cross-call memo (tests measuring re-expansion). */
export function resetClassifyMemo(): void {
  memo.clear();
  classifyStats.schemaPairs = 0;
  classifyStats.memoHits = 0;
}

/** Severity order for summarizing a set of changes. */
export function worstClass(cs: ChangeClass[]): ChangeClass | undefined {
  const order: ChangeClass[] = [B, U, N, A];
  for (const c of order) if (cs.includes(c)) return c;
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// unclassified identity-path diff (sync gate)

function elementIdOf(n: MNode, i: number, t: 'seq' | 'set'): string {
  if (n.t === 'leaf') return `v:${canonicalJson(n.v)}`;
  const inn = leafOf(n, 'in'), name = leafOf(n, 'name');
  if (typeof inn === 'string' && typeof name === 'string') return `${inn}:${name}`;
  return t === 'seq' ? `i:${i}` : `h:${n.hash.slice(0, 12)}`;
}

function diffNodes(b: MNode | undefined, a: MNode | undefined, path: string, out: ModelEdit[]): void {
  if (b && a && b.hash === a.hash) return;
  if (b?.scc && a?.scc) {
    const bs = b.scc, as = a.scc;
    diffNodes(bs.members[bs.index], as.members[as.index], path, out);
    for (let k = 0; k < Math.max(bs.members.length, as.members.length); k++) {
      if (k === bs.index && k === as.index) continue;
      diffNodes(bs.members[k], as.members[k], `${path}/$cycle[i:${k}]`, out);
    }
    return;
  }
  if (!b || !a) { out.push({ identityPath: path, action: b ? 'remove' : 'add', ...(b ? { before: materialize(b, 16) } : {}), ...(a ? { after: materialize(a, 16) } : {}) }); return; }
  if (b.t !== a.t || b.t === 'leaf' || b.t === 'cycle') { out.push({ identityPath: path, action: 'replace', before: materialize(b, 16), after: materialize(a, 16) }); return; }
  if (b.t === 'map' || b.t === 'omap') {
    const ae = (a as typeof b).e;
    const bm = new Map(b.e), am = new Map(ae);
    for (const k of [...new Set([...bm.keys(), ...am.keys()])].sort(codePointCompare)) diffNodes(bm.get(k), am.get(k), joinKey(path, k), out);
    if (b.t === 'omap') {
      const common = (x: [string, MNode][], y: Map<string, MNode>) => x.map((e) => e[0]).filter((n) => y.has(n)).join('\u0000');
      if (common(b.e, am) !== common(ae, bm)) out.push({ identityPath: path, action: 'replace', before: b.e.map((e) => e[0]), after: ae.map((e) => e[0]) });
    }
    return;
  }
  const bi: MNode[] = (b as { items: MNode[] }).items, ai: MNode[] = (a as { items: MNode[] }).items;
  if (b.t === 'seq' && bi.length === ai.length) {
    for (let i = 0; i < bi.length; i++) diffNodes(bi[i], ai[i], joinElement(path, `i:${i}`), out);
    return;
  }
  if (b.t === 'seq') { out.push({ identityPath: path, action: 'replace', before: materialize(b, 16), after: materialize(a, 16) }); return; }
  const bmap = new Map(bi.map((x, i) => [elementIdOf(x, i, 'set'), x]));
  const amap = new Map(ai.map((x, i) => [elementIdOf(x, i, 'set'), x]));
  for (const k of [...new Set([...bmap.keys(), ...amap.keys()])].sort(codePointCompare)) diffNodes(bmap.get(k), amap.get(k), joinElement(path, k), out);
}

/** Unclassified identity-path edits between two models (descends only where hashes differ). */
export function diffModels(before: EffectiveModel, after: EffectiveModel): ModelEdit[] {
  const out: ModelEdit[] = [];
  for (const k of [...new Set([...before.operations.keys(), ...after.operations.keys()])].sort(codePointCompare)) {
    diffNodes(before.operations.get(k)?.node as MNode | undefined, after.operations.get(k)?.node as MNode | undefined, k, out);
  }
  diffNodes(before.root.node as MNode, after.root.node as MNode, '#root', out);
  const fb = before as Partial<FullModel>, fa = after as Partial<FullModel>;
  for (const [label, bm, am] of [['securitySchemes', fb.schemes, fa.schemes], ['exports', fb.exports, fa.exports]] as const) {
    if (!bm || !am) continue;
    for (const k of [...new Set([...bm.keys(), ...am.keys()])].sort(codePointCompare)) diffNodes(bm.get(k)?.node as MNode | undefined, am.get(k)?.node as MNode | undefined, `#${label}/${k}`, out);
  }
  const names = (label: string, b: string[], a: string[]) => {
    const bs = new Set(b), as = new Set(a);
    for (const n of a) if (!bs.has(n)) out.push({ identityPath: `#names/${label}/${n}`, action: 'add', after: n });
    for (const n of b) if (!as.has(n)) out.push({ identityPath: `#names/${label}/${n}`, action: 'remove', before: n });
  };
  names('schemas', before.names.schemas, after.names.schemas);
  names('securitySchemes', before.names.securitySchemes, after.names.securitySchemes);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// single keyword value change (merge conflict records, DD §6.14: conflicts use the compare rules)

/**
 * Classification of one keyword value change `before → after` (undefined = absent) in one direction, with the same rules
 * as the model classifier above: bounds tighten/loosen per direction, `pattern`/`format` changes are breaking, enum and
 * type members widen or narrow, annotations are `annotation`, anything else `unclassified`. `element` marks a change of
 * one member of a set-valued keyword (`enum`, `type`, `required`).
 */
export function classifyKeywordChange(keyword: string, before: unknown, after: unknown, dir: 'request' | 'response', element = false): ChangeClass {
  if (before !== undefined && after !== undefined && canonicalJson(before) === canonicalJson(after)) return A;
  const d: Dir = dir;
  const action: Action = before === undefined ? 'add' : after === undefined ? 'remove' : 'replace';
  const isObj = (v: unknown) => v !== null && typeof v === 'object';
  if (ANNOTATION.has(keyword) || keyword === 'summary' || keyword === 'deprecated' || keyword === 'tags') return A;
  if (element) {
    if (keyword === 'enum' || keyword === 'type') return action === 'add' ? byDir(d, N) : action === 'remove' ? byDir(d, B) : U;
    if (keyword === 'required') return action === 'add' ? (isResp(d) ? N : B) : action === 'remove' ? (isResp(d) ? B : N) : U;
    return U;
  }
  if (isObj(before) && !Array.isArray(before) || isObj(after) && !Array.isArray(after)) return U;
  if (MAX.has(keyword) || MIN.has(keyword)) {
    if (typeof before === 'boolean' || typeof after === 'boolean') return byDir(d, action === 'remove' ? N : after === true ? B : N);
    if (action === 'add') return byDir(d, B);
    if (action === 'remove') return byDir(d, N);
    if (typeof before !== 'number' || typeof after !== 'number') return U;
    const tighter = MAX.has(keyword) ? after < before : after > before;
    return byDir(d, tighter ? B : N);
  }
  if (keyword === 'multipleOf') {
    if (action !== 'replace') return byDir(d, action === 'add' ? B : N);
    return typeof before === 'number' && typeof after === 'number' ? byDir(d, before % after === 0 ? N : B) : U;
  }
  if (BOOL_TRUE_TIGHTENS.has(keyword)) return byDir(d, action === 'remove' ? N : after === true ? B : N);
  if (keyword === 'nullable') return byDir(d, action !== 'remove' && after === true ? N : before === true ? B : N);
  if (keyword === 'pattern' || keyword === 'format') return byDir(d, action === 'remove' ? N : B, action === 'replace' ? B : undefined);
  if (keyword === 'default') return byDir(d, action === 'add' ? N : B);
  if (keyword === 'const') return isResp(d) ? (action === 'add' ? N : B) : (action === 'remove' ? N : B);
  if (keyword === 'contentEncoding' || keyword === 'contentMediaType') return B;
  if (keyword === 'required' && (typeof before === 'boolean' || typeof after === 'boolean')) return after === true ? B : N;
  const members = (v: unknown) => new Set((Array.isArray(v) ? v : v === undefined ? [] : [v]).map((x) => canonicalJson(x)));
  if (keyword === 'enum' || keyword === 'type') {
    if (action !== 'replace') return keyword === 'enum' ? byDir(d, action === 'add' ? B : N) : byDir(d, action === 'add' ? B : N);
    const bs = members(before), as = members(after);
    const added = [...as].some((x) => !bs.has(x)), removed = [...bs].some((x) => !as.has(x));
    return worstClass([...(added ? [byDir(d, N)] : []), ...(removed ? [byDir(d, B)] : [])]) ?? A;
  }
  if (keyword === 'required' && (Array.isArray(before) || Array.isArray(after))) {
    const bs = members(before), as = members(after);
    const added = [...as].some((x) => !bs.has(x)), removed = [...bs].some((x) => !as.has(x));
    return worstClass([...(added ? [isResp(d) ? N : B] : []), ...(removed ? [isResp(d) ? B : N] : [])]) ?? A;
  }
  return U;
}
