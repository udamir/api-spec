/**
 * View normalization (EMD §3.7, first bundle step for entity trees; POC E-36).
 *
 * For every component schema whose `allOf` reaches an entity (views, projections in `_schemas/`, entities composed of
 * field groups) and for every inline projection in an operation:
 *
 * 1. inline projections are extracted into components named `<OperationIdPascal><Slot>`;
 * 2. the `allOf` members are merged with the pinned allof-merge adapter (`src/compose`), so origins survive (entity
 *    file for the base definition, view file for each tightening);
 * 3. properties whose schema is `false` are dropped (or kept as `false` with `exclusions: 'forbid'`);
 * 4. a closed member (`unevaluatedProperties: false` next to the kept `properties`) keeps only the listed properties and
 *    becomes `additionalProperties: false` (exact for a flat schema);
 * 5. `readOnly` fields are dropped in request positions and `writeOnly` fields in response positions; a projection
 *    with such fields used in both positions yields `<Name>Request` and `<Name>Response` (containers that reach a
 *    split component and are used in both positions are split the same way, so every reference stays exact);
 * 6. with `annotate`, every normalized view and projection carries `x-aspec-view` (EMD 0.4 called it
 *    `x-apispec-view`; renamed for consistency with the other `x-aspec-*` extensions, TC-E36-07).
 *
 * Rule for telling view compositions from inheritance in the generator output (TC-E36-06): an `allOf` is a view
 * composition when one of its members reaches an entity component through `$ref`s and nested `allOf`s; every other
 * `allOf` is inheritance and is kept by `--allof keep`.
 */
import { clone, codePointCompare, escapePointer, isPlainObject, pointerOf } from '../util/canon.ts';
import { OriginIndex, type NodeOrigin } from '../assemble/assemble.ts';
import { compose } from '../compose/compose.ts';
import { HTTP_METHODS } from '../oas/tables.ts';
import { pascal } from '../layout/naming.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import type { Tree } from '../layout/tree.ts';
import type { RepoPath } from '../store/store.ts';

export type Position = 'request' | 'response';

/** What `x-aspec-view` says about a normalized component (also returned to callers without annotation). */
export interface ViewAnnotation {
  /** entity component name the view is over */
  entity: string;
  /** entity revision from `x-aspec-rev.revision` (EMD 0.4 replaces `entityVersion`) */
  entityRevision?: number;
  /** view short name (`create`, `v2/read`) for view files; absent for projections */
  view?: string;
  /** for projections: the view component the projection builds on */
  base?: string;
  /** the position this variant serves, when the component was filtered for one position */
  position?: Position;
  /** entity fields excluded by `false` or by a closed view, code-point order */
  excluded: string[];
  /** fields dropped by position (`readOnly` in requests, `writeOnly` in responses) */
  filtered: string[];
  required: string[];
  /** field → the override keywords that tighten it (as authored, references rewritten to components) */
  tightened: Record<string, Record<string, unknown>>;
  /** property → embedded view component (final name) */
  embedded: Record<string, string>;
  /** properties added by the view that the entity does not define (embedded ones included) */
  added: string[];
  closed?: boolean;
}

export interface NormalizedComponent {
  /** final component name */
  name: string;
  /** source component name, or the inline site pointer for an extracted projection */
  source: string;
  kind: 'entity' | 'view' | 'projection';
  file?: RepoPath;
  annotation: ViewAnnotation;
}

export interface NormalizeOptions {
  /** add `x-aspec-view` to normalized components (generator output) */
  annotate?: boolean;
  /** `drop` (default, EMD §3.7) removes excluded properties; `forbid` keeps them as `false` */
  exclusions?: 'drop' | 'forbid';
  /** position filtering of readOnly/writeOnly (default true) */
  positions?: boolean;
}

export interface NormalizeResult {
  doc: Record<string, unknown>;
  origins: OriginIndex;
  findings: Finding[];
  /** final component name → what it is */
  components: Map<string, NormalizedComponent>;
  /** source component (or site pointer) → final names per position (`both` when not split) */
  renames: Map<string, { request?: string; response?: string; both?: string }>;
  /** inline projection site pointer → component name */
  extracted: Map<string, string>;
}

const CS = '#/components/schemas/';
type Obj = Record<string, unknown>;
const refName = (r: unknown): string | undefined => (typeof r === 'string' && r.startsWith(CS) ? r.slice(CS.length).replace(/~1/g, '/').replace(/~0/g, '~') : undefined);
const sp = (name: string) => pointerOf(['components', 'schemas', name]);

/** Move (or copy) the origin entries of a subtree to another pointer. */
function moveOrigins(origins: OriginIndex, from: string, to: string, keepSource = false): void {
  const all = origins.lookupAll(from);
  const entries = [...origins.map.entries()].filter(([k]) => k === from || k.startsWith(from + '/'));
  if (!keepSource) for (const [k] of entries) origins.map.delete(k);
  if (all) origins.set(to, all);
  for (const [k, v] of entries) if (k !== from) origins.set(to + k.slice(from.length), v);
}

/** The entity-model normalization of an assembled document (in place on a copy; the input is not modified). */
export function normalizeViews(tree: Tree, input: Record<string, unknown>, inputOrigins: OriginIndex, opts: NormalizeOptions = {}): NormalizeResult {
  const doc = clone(input);
  const origins = inputOrigins.copy();
  const findings: Finding[] = [];
  const components = new Map<string, NormalizedComponent>();
  const renames: NormalizeResult['renames'] = new Map();
  const extracted = new Map<string, string>();
  const comps = (isPlainObject(doc.components) && isPlainObject((doc.components as Obj).schemas) ? (doc.components as Obj).schemas : undefined) as Obj | undefined;
  if (!comps) return { doc, origins, findings, components, renames, extracted };

  // ---- entity-model component categories from the tree ----
  const category = new Map<string, { category: string; file: RepoPath }>();
  for (const s of tree.schemaByFile.values()) category.set(s.name, { category: s.category, file: s.file });
  const entityNames = new Set([...category].filter(([, c]) => c.category === 'entity').map(([n]) => n));
  if (!entityNames.size) return { doc, origins, findings, components, renames, extracted };
  const viewShort = (name: string): string | undefined => {
    const c = category.get(name);
    if (c?.category !== 'view') return undefined;
    const m = /\/views\/(.+)\.yaml$/.exec(c.file);
    return m?.[1];
  };

  // ---- does a schema reach an entity through allOf ($ref chains and nested allOf)? ----
  const memo = new Map<string, string | undefined>();
  const entityOfComponent = (name: string, stack: Set<string> = new Set()): string | undefined => {
    if (entityNames.has(name)) return name;
    if (memo.has(name)) return memo.get(name);
    if (stack.has(name)) return undefined;
    stack.add(name);
    const r = entityThroughAllOf(comps[name], stack);
    memo.set(name, r);
    return r;
  };
  const entityThroughAllOf = (s: unknown, stack: Set<string> = new Set()): string | undefined => {
    if (!isPlainObject(s)) return undefined;
    const members: unknown[] = [];
    if (Array.isArray(s.allOf)) members.push(...s.allOf);
    if (typeof s.$ref === 'string' && Object.keys(s).length > 1) members.push({ $ref: s.$ref });
    for (const m of members) {
      if (!isPlainObject(m)) continue;
      const n = refName(m.$ref);
      if (n !== undefined && Object.keys(m).length === 1) { const e = entityOfComponent(n, stack); if (e) return e; continue; }
      const e = entityThroughAllOf(m, stack);
      if (e) return e;
    }
    return undefined;
  };

  // ---- 1. extract inline projections from operations ----
  const taken = new Set(Object.keys(comps));
  const uniqueName = (wanted: string, site: string, why: string): string => {
    if (!taken.has(wanted)) { taken.add(wanted); return wanted; }
    let i = 2;
    while (taken.has(`${wanted}${i}`)) i++;
    const got = `${wanted}${i}`;
    taken.add(got);
    const o = origins.lookup(site);
    findings.push(makeFinding({ rule: 'BD-006', level: 'W', ...(o ? { file: o.file, pointer: o.pointer } : {}), identityPath: site, template: 'view-name-collision', text: 'The generated component name is already taken; a numbered name was used.', actual: { wanted, used: got, reason: why } }));
    return got;
  };
  const slotOf = (rest: (string | number)[], op: Obj): string | undefined => {
    let i = 0;
    let slot = '';
    const k0 = rest[0];
    if (k0 === 'requestBody') {
      const content = isPlainObject(op.requestBody) && isPlainObject((op.requestBody as Obj).content) ? Object.keys((op.requestBody as Obj).content as Obj) : [];
      slot = 'Request' + (content.length > 1 && !/json/.test(String(rest[2])) ? pascalSafe(String(rest[2]).split('/').pop()!) : '');
      i = 4;
    } else if (k0 === 'responses') {
      const code = String(rest[1]);
      const withBody = isPlainObject(op.responses) ? Object.entries(op.responses as Obj).filter(([c, r]) => /^2/.test(c) && isPlainObject(r) && isPlainObject(r.content)).map(([c]) => c) : [];
      slot = 'Response' + (/^2/.test(code) && withBody.length <= 1 ? '' : code);
      if (rest[2] === 'headers') { slot += 'Header' + pascalSafe(String(rest[3])); i = 5; } else i = 5;
    } else if (k0 === 'parameters') {
      const p = Array.isArray(op.parameters) ? (op.parameters as Obj[])[Number(rest[1])] : undefined;
      slot = 'Param' + pascalSafe(String(p?.name ?? rest[1]));
      i = 3;
    } else return undefined;
    for (; i < rest.length; i++) {
      const k = rest[i];
      if (k === 'items') slot += 'Item';
      else if (k === 'properties') { slot += pascalSafe(String(rest[++i])); }
      else if (k === 'additionalProperties') slot += 'Value';
      else if (k === 'oneOf' || k === 'anyOf' || k === 'allOf') { slot += `Option${Number(rest[++i]) + 1}`; }
    }
    return slot;
  };
  const visitInline = (node: unknown, segs: (string | number)[], op: Obj, opSegs: (string | number)[]) => {
    if (Array.isArray(node)) { node.forEach((x, i) => visitInline(x, [...segs, i], op, opSegs)); return; }
    if (!isPlainObject(node)) return;
    for (const [k, v] of Object.entries(node)) {
      if (k === 'callbacks' && isPlainObject(v)) {
        for (const [cb, exprs] of Object.entries(v)) if (isPlainObject(exprs)) for (const [ex, item] of Object.entries(exprs)) if (isPlainObject(item)) for (const m of HTTP_METHODS) if (isPlainObject(item[m])) visitInline(item[m], [...segs, k, cb, ex, m], item[m] as Obj, [...segs, k, cb, ex, m]);
        continue;
      }
      if ((k === 'schema') && isPlainObject(v) && entityThroughAllOf(v)) {
        // the schema object is the projection; extract it
        extractAt([...segs, k], v, op, opSegs);
        continue;
      }
      if (k === 'schema' && isPlainObject(v)) { visitSchema(v, [...segs, k], op, opSegs); continue; }
      if (k === 'examples' || k === 'example') continue;
      visitInline(v, [...segs, k], op, opSegs);
    }
  };
  const visitSchema = (s: Obj, segs: (string | number)[], op: Obj, opSegs: (string | number)[]) => {
    const sub = (k: string, v: unknown, extra: (string | number)[] = []) => {
      if (!isPlainObject(v)) return;
      const at = [...segs, k, ...extra];
      if (entityThroughAllOf(v)) extractAt(at, v, op, opSegs);
      else visitSchema(v, at, op, opSegs);
    };
    for (const k of ['items', 'additionalProperties']) sub(k, s[k]);
    if (isPlainObject(s.properties)) for (const [n, v] of Object.entries(s.properties)) sub('properties', v, [n]);
    for (const c of ['oneOf', 'anyOf']) if (Array.isArray(s[c])) (s[c] as unknown[]).forEach((v, i) => sub(c, v, [i]));
  };
  const extractAt = (segs: (string | number)[], v: Obj, op: Obj, opSegs: (string | number)[]) => {
    const slot = slotOf(segs.slice(opSegs.length), op);
    const opId = typeof op.operationId === 'string' ? op.operationId : 'Operation';
    const site = pointerOf(segs);
    const name = uniqueName(pascalSafe(opId) + (slot ?? 'Schema'), site, 'projection');
    comps[name] = v;
    moveOrigins(origins, site, sp(name));
    const o = origins.lookup(sp(name));
    if (o) origins.set(site, { ...o, role: 'generated' });
    setAtSegs(doc, segs, { $ref: CS + escapePointer(name) });
    extracted.set(site, name);
    category.set(name, { category: 'projection', file: o?.file ?? '' });
  };
  const opRoots: { op: Obj; segs: (string | number)[] }[] = [];
  for (const top of ['paths', 'webhooks'] as const) {
    const items = doc[top];
    if (!isPlainObject(items)) continue;
    for (const p of Object.keys(items).sort(codePointCompare)) {
      const item = items[p];
      if (!isPlainObject(item)) continue;
      for (const m of HTTP_METHODS) if (isPlainObject(item[m])) opRoots.push({ op: item[m] as Obj, segs: [top, p, m] });
    }
  }
  for (const { op, segs } of opRoots) visitInline(op, segs, op, segs);

  // ---- 2. targets and their specs (before the merge) ----
  const targets = Object.keys(comps).filter((n) => (entityNames.has(n) ? isPlainObject(comps[n]) && Array.isArray((comps[n] as Obj).allOf) : !!entityThroughAllOf(comps[n]))).sort(codePointCompare);
  const targetSet = new Set(targets);
  const specs = new Map<string, ViewAnnotation & { kept?: string[]; closedSibling?: boolean }>();
  const entityFields = (e: string): Obj => {
    const s = comps[e];
    if (!isPlainObject(s)) return {};
    const out: Obj = {};
    const collect = (x: unknown, depth = 0) => {
      if (!isPlainObject(x) || depth > 8) return;
      if (isPlainObject(x.properties)) Object.assign(out, x.properties);
      if (Array.isArray(x.allOf)) for (const m of x.allOf) collect(isPlainObject(m) && refName(m.$ref) ? comps[refName(m.$ref)!] : m, depth + 1);
    };
    collect(s);
    return out;
  };
  for (const t of targets) {
    const s = comps[t] as Obj;
    if (entityNames.has(t)) { specs.set(t, { entity: t, excluded: [], filtered: [], required: [], tightened: {}, embedded: {}, added: [] }); continue; }
    const entity = entityThroughAllOf(s)!;
    const fields = entityFields(entity);
    const spec: ViewAnnotation & { kept?: string[]; closedSibling?: boolean } = { entity, excluded: [], filtered: [], required: [], tightened: {}, embedded: {}, added: [] };
    const vs = viewShort(t);
    if (vs) spec.view = vs;
    const members = Array.isArray(s.allOf) ? [...(s.allOf as unknown[])] : [];
    const { allOf: _a, ...siblings } = s;
    void _a;
    if (typeof siblings.$ref === 'string') { members.unshift({ $ref: siblings.$ref }); delete siblings.$ref; }
    if (Object.keys(siblings).length) members.push(siblings);
    for (const m of members) {
      if (!isPlainObject(m)) continue;
      const rn = refName(m.$ref);
      if (rn !== undefined && Object.keys(m).length === 1) {
        if (!vs && rn !== entity && targetSet.has(rn)) spec.base ??= rn;
        continue;
      }
      if (Array.isArray(m.required)) for (const r of m.required) if (typeof r === 'string' && !spec.required.includes(r)) spec.required.push(r);
      if (isPlainObject(m.properties)) for (const [k, v] of Object.entries(m.properties)) {
        if (v === false) { if (!spec.excluded.includes(k)) spec.excluded.push(k); continue; }
        if (k in fields) { if (isPlainObject(v) && Object.keys(v).length) spec.tightened[k] = clone(v); }
        else if (!spec.added.includes(k)) spec.added.push(k);
        const emb = isPlainObject(v) ? refName(v.$ref) ?? (isPlainObject(v.items) ? refName((v.items as Obj).$ref) : undefined) : undefined;
        if (emb && category.get(emb)?.category === 'view') spec.embedded[k] = emb;
      }
      if (m.unevaluatedProperties === false) {
        spec.closed = true;
        if (m === siblings) spec.closedSibling = true;
        else spec.kept = Object.keys(isPlainObject(m.properties) ? m.properties : {}).filter((k) => (m.properties as Obj)[k] !== false);
      }
    }
    const rev = isPlainObject(comps[entity]) && isPlainObject((comps[entity] as Obj)['x-aspec-rev']) ? ((comps[entity] as Obj)['x-aspec-rev'] as Obj).revision : undefined;
    if (typeof rev === 'number') spec.entityRevision = rev;
    specs.set(t, spec);
  }

  // ---- 3. merge the targets (closure of referenced components only) ----
  if (targets.length) {
    const closure = new Set<string>();
    const queue = [...targets];
    while (queue.length) {
      const n = queue.pop()!;
      if (closure.has(n) || !(n in comps)) continue;
      closure.add(n);
      refsOf(comps[n], (r) => { if (!closure.has(r)) queue.push(r); });
    }
    const subSchemas: Obj = {};
    for (const n of [...closure].sort(codePointCompare)) subSchemas[n] = clone(comps[n]);
    // closed members: the library merges unevaluatedProperties with last-wins; the closure is applied after the merge
    for (const t of targets) {
      const s = subSchemas[t];
      if (!isPlainObject(s) || !specs.get(t)?.closed) continue;
      if (Array.isArray(s.allOf)) for (const m of s.allOf) if (isPlainObject(m) && m.unevaluatedProperties === false) delete m.unevaluatedProperties;
      if (s.unevaluatedProperties === false) delete s.unevaluatedProperties;
    }
    const sub = { openapi: doc.openapi, info: doc.info, paths: {}, components: { schemas: subSchemas } };
    const c = compose(sub, origins);
    for (const e of c.errors) {
      const m = /^\/components\/schemas\/([^/]+)/.exec(e.pointer);
      const owner = m ? m[1]!.replace(/~1/g, '/').replace(/~0/g, '~') : undefined;
      if (!owner || !targetSet.has(owner)) continue;
      const primary = e.members[0] ?? origins.lookup(e.pointer);
      findings.push(makeFinding({
        rule: e.kind === 'conflict' ? 'BD-001' : 'BD-003', level: 'E',
        ...(primary ? { file: primary.file, pointer: primary.pointer } : {}), identityPath: e.pointer,
        template: e.kind === 'conflict' ? 'allof-conflict' : 'merge-coverage',
        text: e.kind === 'conflict' ? `allOf members conflict at ${e.pointer}.` : `The pinned allof-merge cannot merge the composition at ${e.pointer}.`,
        actual: e.detail, related: e.members.slice(1).map((x) => ({ file: x.file, pointer: x.pointer, role: 'member' })),
      }));
    }
    const merged = (c.value.components as Obj).schemas as Obj;
    // allof-merge answers a second use of an already resolved subschema with a JSON-pointer `$ref` into the first
    // place it was merged (`#/components/schemas/ClientUpdate/properties/settings/anyOf/0`); such references break
    // when components are split or renamed and confuse generators, so they are inlined
    const inlinePointers = (v: unknown, depth = 0): unknown => {
      if (Array.isArray(v)) return v.map((x) => inlinePointers(x, depth));
      if (!isPlainObject(v)) return v;
      if (typeof v.$ref === 'string' && v.$ref.startsWith(CS) && v.$ref.slice(CS.length).includes('/') && depth < 32) {
        let target: unknown = c.value;
        for (const seg of v.$ref.slice(2).split('/')) target = isPlainObject(target) ? target[decodeURIComponent(seg).replace(/~1/g, '/').replace(/~0/g, '~')] : Array.isArray(target) ? target[Number(seg)] : undefined;
        if (target !== undefined) {
          const { $ref: _r, ...siblings } = v;
          void _r;
          return inlinePointers({ ...clone(target as Obj), ...siblings }, depth + 1);
        }
      }
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, inlinePointers(x, depth)]));
    };
    for (const t of targets) merged[t] = inlinePointers(merged[t]);
    for (const t of targets) {
      const p = sp(t);
      // every member that defines a property contributes an origin to it (entity first, then views, then overrides)
      const propOrigins = new Map<string, NodeOrigin[]>();
      const members = (v: unknown, ptr: string, depth: number, out: { v: Obj; ptr: string }[]) => {
        if (!isPlainObject(v) || depth > 16) return;
        const rn = refName(v.$ref);
        if (rn !== undefined && rn in subSchemas) members(subSchemas[rn], sp(rn), depth + 1, out);
        if (Array.isArray(v.allOf)) (v.allOf as unknown[]).forEach((m, i) => members(m, `${ptr}/allOf/${i}`, depth + 1, out));
        if (isPlainObject(v.properties)) out.push({ v, ptr });
      };
      const ms: { v: Obj; ptr: string }[] = [];
      members(subSchemas[t], p, 0, ms);
      for (const m of ms) for (const [k, x] of Object.entries(m.v.properties as Obj)) {
        if (x === false) continue;
        const o = origins.lookup(`${m.ptr}/properties/${escapePointer(k)}`);
        if (!o) continue;
        const list = propOrigins.get(k) ?? [];
        if (!list.some((y) => y.file === o.file && y.pointer === o.pointer)) list.push(o.role === 'definition' ? { ...o, role: 'allOf-member' } : o);
        propOrigins.set(k, list);
      }
      comps[t] = merged[t];
      for (const k of [...origins.map.keys()]) if (k === p || k.startsWith(p + '/')) origins.map.delete(k);
      for (const [k, v] of c.origins.map) if (k === p || k.startsWith(p + '/')) origins.map.set(k, v);
      for (const [k, list] of propOrigins) if (list.length > 1) origins.set(`${p}/properties/${escapePointer(k)}`, list);
      // the library prunes combinator branches below properties silently (`oneOf: [null]`); never silent here
      walkInlineSchema(comps[t], (x) => {
        for (const comb of ['oneOf', 'anyOf']) {
          const b = x[comb];
          if (Array.isArray(b) && (b.length === 0 || b.some((y) => y === null || y === undefined))) {
            const o = origins.lookup(p);
            findings.push(makeFinding({ rule: 'BD-001', level: 'E', ...(o ? { file: o.file, pointer: o.pointer } : {}), identityPath: p, template: 'allof-conflict', text: `allOf members conflict at ${p}.`, actual: { keyword: comb, reason: 'every branch contradicts the merged sibling keywords' } }));
            x[comb] = b.filter((y) => y !== null && y !== undefined);
          }
        }
      });
    }
  }

  // ---- 4. exclusions, closed views, inherited entity metadata ----
  for (const t of targets) {
    const s = comps[t];
    const spec = specs.get(t)!;
    if (!isPlainObject(s)) continue;
    if (!entityNames.has(t)) { delete s['x-aspec-entity']; delete s['x-aspec-rev']; }
    const props = isPlainObject(s.properties) ? s.properties as Obj : undefined;
    const req = Array.isArray(s.required) ? (s.required as unknown[]).filter((x): x is string => typeof x === 'string') : [];
    const dropped: string[] = [];
    if (props) {
      for (const [k, v] of Object.entries(props)) if (v === false && opts.exclusions !== 'forbid') { delete props[k]; dropped.push(k); }
      if (spec.kept) for (const k of Object.keys(props)) if (!spec.kept.includes(k)) { delete props[k]; dropped.push(k); if (!spec.excluded.includes(k)) spec.excluded.push(k); }
    }
    if (spec.closed) { s.additionalProperties = false; delete s.unevaluatedProperties; }
    const bad = req.filter((r) => spec.excluded.includes(r) || (spec.kept && !spec.kept.includes(r)));
    if (bad.length) {
      const o = origins.lookup(sp(t));
      findings.push(makeFinding({ rule: 'BD-001', level: 'E', ...(o ? { file: o.file, pointer: o.pointer } : {}), identityPath: sp(t), template: 'allof-conflict', text: `allOf members conflict at ${sp(t)}.`, actual: { keyword: 'required', excluded: bad } }));
    }
    if (dropped.length && opts.exclusions !== 'forbid') {
      const left = req.filter((r) => !dropped.includes(r));
      if (left.length) s.required = left; else delete s.required;
    }
    if (props && !Object.keys(props).length && !spec.closed) delete s.properties;
    spec.excluded.sort(codePointCompare);
  }

  // ---- 5. positions ----
  const posOf = new Map<string, Set<Position>>();
  const posQueue: [string, Position][] = [];
  const addPos = (n: string, p: Position) => { const s = posOf.get(n) ?? new Set(); if (!s.has(p)) { s.add(p); posOf.set(n, s); posQueue.push([n, p]); } };
  const walkOp = (op: Obj, inverted: boolean, visit: (v: unknown, segs: (string | number)[], p: Position) => void, segs: (string | number)[]) => {
    const req: Position = inverted ? 'response' : 'request';
    const res: Position = inverted ? 'request' : 'response';
    if (op.requestBody !== undefined) visit(op.requestBody, [...segs, 'requestBody'], req);
    if (op.parameters !== undefined) visit(op.parameters, [...segs, 'parameters'], req);
    if (op.responses !== undefined) visit(op.responses, [...segs, 'responses'], res);
    if (isPlainObject(op.callbacks)) for (const [cb, exprs] of Object.entries(op.callbacks)) if (isPlainObject(exprs)) for (const [ex, item] of Object.entries(exprs)) if (isPlainObject(item)) {
      if (item.parameters !== undefined) visit(item.parameters, [...segs, 'callbacks', cb, ex, 'parameters'], inverted ? 'request' : 'response');
      for (const m of HTTP_METHODS) if (isPlainObject(item[m])) walkOp(item[m] as Obj, !inverted, visit, [...segs, 'callbacks', cb, ex, m]);
    }
  };
  const opsWithPos: { op: Obj; segs: (string | number)[]; inverted: boolean }[] = [];
  for (const top of ['paths', 'webhooks'] as const) {
    const items = doc[top];
    if (!isPlainObject(items)) continue;
    for (const p of Object.keys(items).sort(codePointCompare)) {
      const item = items[p];
      if (!isPlainObject(item)) continue;
      if (item.parameters !== undefined) for (const r of refsList(item.parameters)) addPos(r, top === 'webhooks' ? 'response' : 'request');
      for (const m of HTTP_METHODS) if (isPlainObject(item[m])) opsWithPos.push({ op: item[m] as Obj, segs: [top, p, m], inverted: top === 'webhooks' });
    }
  }
  for (const o of opsWithPos) walkOp(o.op, o.inverted, (v, _s, p) => { for (const r of refsList(v)) addPos(r, p); }, o.segs);
  while (posQueue.length) {
    const [n, p] = posQueue.shift()!;
    for (const r of refsList(comps[n])) addPos(r, p);
  }
  const positional = (s: unknown): boolean => {
    let found = false;
    walkInlineSchema(s, (x) => { if (isPlainObject(x.properties)) for (const v of Object.values(x.properties)) if (isPlainObject(v) && (v.readOnly === true || v.writeOnly === true)) found = true; });
    return found;
  };
  const sensitive = new Set<string>();
  if (opts.positions !== false) {
    for (const t of targets) if (!entityNames.has(t) && positional(comps[t])) sensitive.add(t);
    // containers that reach a sensitive component are sensitive as well (their references differ by position)
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of Object.keys(comps)) if (!sensitive.has(n) && refsList(comps[n]).some((r) => sensitive.has(r))) { sensitive.add(n); grew = true; }
    }
  }
  const split = [...sensitive].filter((n) => posOf.get(n)?.size === 2).sort(codePointCompare);
  const variant = new Map<string, { request: string; response: string }>();
  for (const n of split) variant.set(n, { request: uniqueName(`${n}Request`, sp(n), 'position split'), response: uniqueName(`${n}Response`, sp(n), 'position split') });
  const nameFor = (n: string, p: Position | undefined): string => { const v = variant.get(n); return v ? v[p ?? 'response'] : n; };
  const rewriteRefs = (v: unknown, p: Position | undefined) => walkRefs(v, (node) => {
    const r = refName(node.$ref);
    if (r !== undefined && variant.has(r)) node.$ref = CS + escapePointer(nameFor(r, p));
  });
  const filterFor = (name: string, s: unknown, p: Position): string[] => {
    const dropped: string[] = [];
    if (!targetSet.has(name) || entityNames.has(name)) return dropped;
    const drop = p === 'request' ? 'readOnly' : 'writeOnly';
    walkInlineSchema(s, (x, depth) => {
      if (!isPlainObject(x.properties)) return;
      const gone: string[] = [];
      for (const [k, v] of Object.entries(x.properties)) if (isPlainObject(v) && v[drop] === true) { delete (x.properties as Obj)[k]; gone.push(k); }
      if (gone.length && Array.isArray(x.required)) { const left = (x.required as unknown[]).filter((r) => !gone.includes(r as string)); if (left.length) x.required = left; else delete x.required; }
      if (depth === 0) dropped.push(...gone);
    });
    return dropped.sort(codePointCompare);
  };

  // operations: references by position
  for (const o of opsWithPos) walkOp(o.op, o.inverted, (v, _s, p) => rewriteRefs(v, p), o.segs);
  for (const top of ['paths', 'webhooks'] as const) {
    const items = doc[top];
    if (isPlainObject(items)) for (const item of Object.values(items)) if (isPlainObject(item) && item.parameters !== undefined) rewriteRefs(item.parameters, top === 'webhooks' ? 'response' : 'request');
  }
  // components: split, filter, rewrite
  const filteredBy = new Map<string, string[]>();
  for (const n of Object.keys(comps).sort(codePointCompare)) {
    const ps = posOf.get(n);
    const v = variant.get(n);
    if (v) {
      for (const p of ['request', 'response'] as const) {
        const copy = clone(comps[n]);
        filteredBy.set(v[p], filterFor(n, copy, p));
        rewriteRefs(copy, p);
        comps[v[p]] = copy;
        moveOrigins(origins, sp(n), sp(v[p]), true);
      }
      delete comps[n];
      for (const k of [...origins.map.keys()]) if (k === sp(n) || k.startsWith(sp(n) + '/')) origins.map.delete(k);
      renames.set(n, { request: v.request, response: v.response });
      continue;
    }
    const single = ps?.size === 1 ? [...ps][0] : undefined;
    if (single && sensitive.has(n)) filteredBy.set(n, filterFor(n, comps[n], single));
    rewriteRefs(comps[n], single);
    if (targetSet.has(n)) renames.set(n, { both: n });
  }

  // ---- 6. annotations and the result map ----
  const finalNames = (src: string): { name: string; position?: Position }[] => {
    const v = variant.get(src);
    if (v) return [{ name: v.request, position: 'request' }, { name: v.response, position: 'response' }];
    const ps = posOf.get(src);
    return [{ name: src, ...(ps?.size === 1 && sensitive.has(src) ? { position: [...ps][0]! } : {}) }];
  };
  for (const t of targets) {
    const spec = specs.get(t)!;
    const kind: NormalizedComponent['kind'] = entityNames.has(t) ? 'entity' : category.get(t)?.category === 'view' ? 'view' : 'projection';
    for (const { name, position } of finalNames(t)) {
      const ann: ViewAnnotation = {
        entity: spec.entity,
        ...(spec.entityRevision !== undefined ? { entityRevision: spec.entityRevision } : {}),
        ...(spec.view ? { view: spec.view } : {}),
        ...(spec.base ? { base: nameFor(spec.base, position) } : {}),
        ...(position ? { position } : {}),
        excluded: [...spec.excluded],
        filtered: filteredBy.get(name) ?? [],
        required: [...spec.required].sort(codePointCompare).filter((r) => !(filteredBy.get(name) ?? []).includes(r)),
        tightened: sortKeys(spec.tightened),
        embedded: Object.fromEntries(Object.entries(spec.embedded).sort((a, b) => codePointCompare(a[0], b[0])).map(([k, e]) => [k, nameFor(e, position)])),
        added: [...spec.added].sort(codePointCompare),
        ...(spec.closed ? { closed: true } : {}),
      };
      rewriteRefs(ann.tightened, position);
      const file = category.get(t)?.file;
      components.set(name, { name, source: t, kind, ...(file ? { file } : {}), annotation: ann });
      if (opts.annotate && kind !== 'entity' && isPlainObject(comps[name])) {
        (comps[name] as Obj)['x-aspec-view'] = annotationValue(ann);
        const o: NodeOrigin | undefined = origins.lookup(sp(name));
        if (o) origins.set(sp(name) + '/x-aspec-view', { file: o.file, pointer: '', role: 'generated' });
      }
    }
  }
  for (const e of [...entityNames].sort(codePointCompare)) {
    if (components.has(e) || !(e in comps)) continue;
    const file = category.get(e)?.file;
    components.set(e, { name: e, source: e, kind: 'entity', ...(file ? { file } : {}), annotation: { entity: e, excluded: [], filtered: [], required: [], tightened: {}, embedded: {}, added: [] } });
  }
  (doc.components as Obj).schemas = Object.fromEntries(Object.keys(comps).sort(codePointCompare).map((k) => [k, comps[k]]));
  return { doc, origins, findings, components, renames, extracted };
}

/** `x-aspec-view` value: empty lists and maps are omitted, keys in a fixed order. */
export function annotationValue(a: ViewAnnotation): Obj {
  const out: Obj = { entity: a.entity };
  if (a.entityRevision !== undefined) out.entityRevision = a.entityRevision;
  if (a.view) out.view = a.view;
  if (a.base) out.base = a.base;
  if (a.position) out.position = a.position;
  if (a.required.length) out.required = a.required;
  if (a.excluded.length) out.excluded = a.excluded;
  if (a.filtered.length) out.filtered = a.filtered;
  if (Object.keys(a.tightened).length) out.tightened = a.tightened;
  if (Object.keys(a.embedded).length) out.embedded = a.embedded;
  if (a.added.length) out.added = a.added;
  if (a.closed) out.closed = true;
  return out;
}

/** Remove `x-aspec-view` from every component (render output). */
export function stripViewAnnotations(doc: Record<string, unknown>): void {
  const comps = isPlainObject(doc.components) && isPlainObject((doc.components as Obj).schemas) ? (doc.components as Obj).schemas as Obj : {};
  for (const s of Object.values(comps)) if (isPlainObject(s)) delete s['x-aspec-view'];
}

/** Does a tree use the entity model (any `model/` entity file)? */
export function isEntityTree(tree: Tree): boolean {
  for (const s of tree.schemaByFile.values()) if (s.category === 'entity') return true;
  return false;
}

// ---- helpers ----

function pascalSafe(s: string): string {
  try { return pascal(s); } catch { return s.replace(/[^A-Za-z0-9]/g, ''); }
}

function sortKeys<T>(o: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(o).sort((a, b) => codePointCompare(a[0], b[0])));
}

function setAtSegs(root: Obj, segs: (string | number)[], v: unknown): void {
  let cur: unknown = root;
  for (const s of segs.slice(0, -1)) cur = (cur as Record<string | number, unknown>)[s];
  (cur as Record<string | number, unknown>)[segs[segs.length - 1]!] = v;
}

/** Every `$ref` object below `v` (examples and extensions skipped). */
function walkRefs(v: unknown, fn: (node: Obj) => void): void {
  const stack: unknown[] = [v];
  while (stack.length) {
    const x = stack.pop();
    if (Array.isArray(x)) { stack.push(...x); continue; }
    if (!isPlainObject(x)) continue;
    if (typeof x.$ref === 'string') fn(x);
    for (const [k, y] of Object.entries(x)) if (k !== 'examples' && k !== 'example' && k !== 'x-aspec-view') stack.push(y);
  }
}
/** Component schema names referenced below `v` (`$ref` and discriminator mapping values). */
function refsList(v: unknown): string[] {
  const out = new Set<string>();
  const stack: unknown[] = [v];
  while (stack.length) {
    const x = stack.pop();
    if (Array.isArray(x)) { stack.push(...x); continue; }
    if (!isPlainObject(x)) continue;
    for (const [k, y] of Object.entries(x)) {
      if (k === 'examples' || k === 'example' || k === 'x-aspec-view') continue;
      if (typeof y === 'string' && y.startsWith(CS)) out.add(refName(y)!.split('/')[0]!);
      else stack.push(y);
    }
  }
  return [...out].sort(codePointCompare);
}
function refsOf(v: unknown, fn: (name: string) => void): void { for (const r of refsList(v)) fn(r); }

/** Visit the inline object schemas of `s` (properties, items, additionalProperties, combinator branches), not across `$ref`. */
function walkInlineSchema(s: unknown, fn: (x: Obj, depth: number) => void, depth = 0): void {
  if (!isPlainObject(s) || depth > 32) return;
  fn(s, depth);
  if (isPlainObject(s.properties)) for (const v of Object.values(s.properties)) walkInlineSchema(v, fn, depth + 1);
  for (const k of ['items', 'additionalProperties']) walkInlineSchema(s[k], fn, depth + 1);
  for (const c of ['oneOf', 'anyOf', 'allOf']) if (Array.isArray(s[c])) for (const b of s[c] as unknown[]) walkInlineSchema(b, fn, depth);
}
