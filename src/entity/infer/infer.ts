/**
 * Entity inference and migration (EMD §10.4, next step P1; E-32). Copy-based tree in, entity tree out:
 *
 * 1. `discoverPayloads` finds the JSON payload objects (payloads.ts).
 * 2. Clustering (R1): top-level payloads by resource folder and name hint, merged into the parent folder's cluster for
 *    action folders (`validate`, `import`, …); embedded payloads join the top-level cluster of the same name when their
 *    fields overlap, otherwise form their own clusters.
 * 3. A cluster is an entity when a payload has an `id`, or it is used by two operations or in both positions; otherwise its
 *    payloads stay where they are (`not-entity`).
 * 4. Entity (R2): the union of fields, each with the widest definition (bounds loosened, `enum`/`type` united, keywords
 *    that differ dropped), no `required`, embedded objects removed (R4). Views (R5): per payload the `required` list,
 *    `false` exclusions, tightenings (the keywords that differ) and embedded view references. Every view is verified to
 *    normalize to exactly its payload; a payload that does not is left in place (`inexact`).
 * 5. Emission: entity and view files under `model/`, bodies rewritten to reference views (envelopes go to `_schemas/`),
 *    unreferenced `_schemas/` files removed with their copy links, optional `x-aspec-rev` stamps (R8: deterministic).
 */
import { canonicalJson, clone, codePointCompare, isPlainObject, parsePointer, escapePointer } from '../../util/canon.ts';
import { pascal } from '../../layout/naming.ts';
import { rootContextForKind } from '../../oas/context.ts';
import { serializeValue } from '../../yaml/serialize.ts';
import { splitHeader, renderHeader } from '../../yaml/header.ts';
import type { Tree } from '../../layout/tree.ts';
import type { RepoPath } from '../../store/store.ts';
import { filterSchema, intersect, LAST_WINS } from '../semantics/normalize.ts';
import { discoverPayloads, hintOf, type Body, type Discovery, type Obj, type Occurrence } from './payloads.ts';

export interface InferOptions {
  /** stamp `x-aspec-rev: {revision: 1, changes: {"1": ticket}}` on every entity and operation (TC-E32-08) */
  ticket?: string;
  /** apply the readOnly proposal (TC-E32-07; a decision, E-33 TC-02) */
  applyReadOnly?: boolean;
  /** minimum field-name Jaccard for joining clusters */
  jaccard?: number;
  /** reference expansions per body before the body is left as it is (see `DiscoverOptions`) */
  maxExpansionsPerBody?: number;
  /**
   * Field annotations (`description`, `examples`, `title`, …): `exact` keeps every payload's own (views restate the ones
   * that differ, the migration is exact); `unify` puts the most frequent one into the entity and drops the differences
   * (an annotation-only change, decided in E-52 and planned in E-33 TC-02).
   */
  annotations?: 'exact' | 'unify';
}

export interface FieldDefinition { schema: unknown; operations: string[] }
export interface Conflict {
  entity: string;
  field: string;
  kind: 'tightening' | 'type' | 'default' | 'items' | 'nested' | 'other';
  /** needs a person's decision (E-52): type conflicts, defaults and structural differences */
  decision: boolean;
  definitions: FieldDefinition[];
}
export interface EntityReport {
  name: string;
  kind: 'resource' | 'value';
  folders: string[];
  fields: string[];
  views: { name: string; file: string; payloads: number; operations: string[] }[];
  relations: Record<string, string>;
  readOnlyCandidates: string[];
  responseOnlyNotReadOnly: string[];
}
export interface NotEntity { operationId: string; slot: string; at: string; reason: 'envelope' | 'not-entity' | 'inexact' | 'non-json' | 'cycle' | 'too-large' | 'combinator' | 'not-in-operation-file'; detail?: string; fields?: string[] }
export interface EmbeddedCase { parentEntity: string; field: string; form: 'object' | 'array' | 'combinator'; view: string; operations: string[] }

export interface InferenceReport {
  counts: {
    bodies: number; jsonBodies: number; payloads: number; payloadsAsViews: number; payloadsLeft: number;
    entities: number; resourceEntities: number; valueEntities: number; views: number;
    localSchemasBefore: number; localSchemasAfter: number; envelopes: number;
    propertyDefinitionsBefore: number; distinctPropertyDefinitionsBefore: number; entityFieldDefinitions: number;
    /** property definitions over every payload object, embedded ones included (compare with entityFieldDefinitions) */
    propertyDefinitionsAll: number;
    linesBefore: Record<string, number>; linesAfter: Record<string, number>;
    reorderedPayloads: number;
    folderConflicts: number; folderConflictFolders: number;
    /** payloads at a body root or in an envelope (EMD §2 counts these), and how many became views */
    topLevelPayloads: number; topLevelAsViews: number;
    /** union branches kept inline because their discriminator has no explicit mapping (implicit values are component names) */
    discriminatorInlineBranches: number;
    /** lines of schema content: `_schemas/` and `model/` files plus every body schema of every operation file */
    schemaLinesBefore: number; schemaLinesAfter: number;
  };
  entities: EntityReport[];
  conflicts: Conflict[];
  /** EMD §2 metric: same property name, same folder, different definition (annotations ignored), over the payloads at body roots and in envelopes */
  folderConflicts: { folder: string; field: string; kind: Conflict['kind']; definitions: FieldDefinition[] }[];
  embedded: EmbeddedCase[];
  notEntity: NotEntity[];
  /** entity fields whose payload definitions differ in documentation keywords (descriptions, examples, …), with the number of variants */
  annotationDrift: { entity: string; field: string; variants: number }[];
  /** `annotations: 'unify'`: the payload fields whose documentation changed, with the operations (planned annotation changes) */
  annotationChanges: { entity: string; field: string; operations: string[] }[];
  /**
   * Fields the entity-model normalization drops by position although the original carried them: `readOnly` properties in
   * request bodies, `writeOnly` ones in responses (EMD §3.7). Unavoidable published changes of the migration (planned).
   */
  positionDrops: { operationId: string; slot: string; field: string; keyword: 'readOnly' | 'writeOnly' }[];
}

export interface InferenceResult { files: Map<RepoPath, string>; report: InferenceReport; discovery: Discovery }

// ---------------------------------------------------------------------------------------------------------------------
// helpers

const ACTION_SEGMENT = /^(validate|import|export|default|copy|clone|bulk|batch|search|check|preview|test)(-|$)/;
const SERVER_FIELD = /^(id|uuid|(created|updated|modified|deleted|last[A-Z]\w*)(At|On|Date|Time|Timestamp)?|\w+At)$/;
const ANNOTATIONS = new Set([...LAST_WINS, 'examples', 'example']);
/** Pure documentation keywords: unified by `annotations: 'unify'` and ignored when grouping conflicts (`default` is not one: clients see it). */
const DOC_KEYWORDS = new Set(['title', 'description', '$comment', 'examples', 'example', 'externalDocs']);
const ENTITY_TOP_EXCLUDED = new Set(['properties', 'required', 'additionalProperties', 'unevaluatedProperties', 'patternProperties', 'propertyNames', 'minProperties', 'maxProperties']);
const FOLD_MIN = new Set(['maxLength', 'maxItems', 'maxProperties', 'maximum', 'exclusiveMaximum']);
const FOLD_MAX = new Set(['minLength', 'minItems', 'minProperties', 'minimum', 'exclusiveMinimum']);

const sortedProps = (s: unknown): unknown => {
  if (Array.isArray(s)) return s.map(sortedProps);
  if (!isPlainObject(s)) return s;
  const out: Obj = {};
  for (const [k, v] of Object.entries(s)) out[k] = k === 'properties' && isPlainObject(v) ? Object.fromEntries(Object.keys(v).sort(codePointCompare).map((p) => [p, sortedProps(v[p])])) : sortedProps(v);
  return out;
};
/** Equality of schemas with property order ignored (the model treats property order as an annotation). */
const sameSchema = (a: unknown, b: unknown) => canonicalJson(sortedProps(a)) === canonicalJson(sortedProps(b));
const props = (s: Obj) => (isPlainObject(s.properties) ? (s.properties as Obj) : {});
const jaccard = (a: Set<string>, b: Set<string>) => { let i = 0; for (const x of a) if (b.has(x)) i++; return i / (a.size + b.size - i || 1); };
const stripAnnotations = (s: unknown): unknown => {
  if (Array.isArray(s)) return s.map(stripAnnotations);
  if (!isPlainObject(s)) return s;
  const out: Obj = {};
  for (const [k, v] of Object.entries(s)) if (!DOC_KEYWORDS.has(k) && !k.startsWith('x-')) out[k] = k === 'properties' && isPlainObject(v) ? Object.fromEntries(Object.entries(v).map(([p, x]) => [p, stripAnnotations(x)])) : stripAnnotations(v);
  return out;
};
/** Only the documentation keywords of a schema, with the structure that holds them (properties, items, combinators). */
const docProjection = (s: unknown): unknown => {
  if (Array.isArray(s)) return s.map(docProjection);
  if (!isPlainObject(s)) return null;
  const out: Obj = {};
  for (const [k, v] of Object.entries(s)) {
    if (DOC_KEYWORDS.has(k)) out[k] = v;
    else if (k === 'properties' && isPlainObject(v)) out[k] = Object.fromEntries(Object.entries(v).map(([p, x]) => [p, docProjection(x)]));
    else if (['items', 'additionalProperties', 'anyOf', 'oneOf', 'allOf'].includes(k)) out[k] = docProjection(v);
  }
  return out;
};
/** Annotations removed from the property schemas only (the object's own annotations are kept and compared). */
const stripFieldAnnotations = (s: unknown): unknown => (isPlainObject(s) && isPlainObject(s.properties) ? { ...s, properties: Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, stripAnnotations(v)])) } : s);
const typeList = (t: unknown) => (typeof t === 'string' ? [t] : Array.isArray(t) ? (t as string[]) : []);

/** Widest single definition of a field across payloads (EMD §3.2 rule 2). */
export function widest(defs: unknown[]): unknown {
  if (defs.every((d) => sameSchema(d, defs[0]))) return clone(defs[0]);
  if (!defs.every(isPlainObject)) return {};
  const objs = defs as Obj[];
  const out: Obj = {};
  for (const k of Object.keys(objs[0]!)) {
    if (!objs.every((d) => k in d)) continue;
    const vals = objs.map((d) => d[k]);
    if (vals.every((v) => sameSchema(v, vals[0]))) { out[k] = clone(vals[0]); continue; }
    if (ANNOTATIONS.has(k) || k.startsWith('x-')) continue;
    if (FOLD_MIN.has(k) && vals.every((v) => typeof v === 'number')) { out[k] = Math.max(...(vals as number[])); continue; }
    if (FOLD_MAX.has(k) && vals.every((v) => typeof v === 'number')) { out[k] = Math.min(...(vals as number[])); continue; }
    if (k === 'enum' && vals.every(Array.isArray)) {
      const seen = new Map<string, unknown>();
      for (const arr of vals as unknown[][]) for (const x of arr) if (!seen.has(canonicalJson(x))) seen.set(canonicalJson(x), x);
      out[k] = [...seen.values()];
      continue;
    }
    if (k === 'type') {
      const u = [...new Set(vals.flatMap(typeList))];
      out[k] = u.length === 1 ? u[0] : u;
      continue;
    }
  }
  return out;
}

/** Keywords of `p` that differ from `e` (the override member of one field). */
function overrideOf(e: unknown, p: unknown): unknown {
  if (sameSchema(e, p)) return undefined;
  if (!isPlainObject(e) || !isPlainObject(p)) return clone(p);
  const out: Obj = {};
  for (const [k, v] of Object.entries(p)) if (!(k in e) || !sameSchema(e[k], v)) out[k] = clone(v);
  return out;
}

/** True when the override reproduces the payload's field exactly. */
function exactField(e: unknown, p: unknown): boolean {
  const o = overrideOf(e, p);
  if (o === undefined) return true;
  if (isPlainObject(e) && Object.keys(e).some((k) => !isPlainObject(p) || !(k in p))) return false;
  return sameSchema(intersect(e, o), p);
}

/** Copy annotation keywords of `source` onto `target`, recursively through properties and items. */
function overlayAnnotations(target: unknown, source: unknown): unknown {
  if (!isPlainObject(target) || !isPlainObject(source)) return target;
  const out: Obj = { ...target };
  for (const [k, v] of Object.entries(source)) {
    if (DOC_KEYWORDS.has(k)) out[k] = clone(v);
    else if (k === 'properties' && isPlainObject(v) && isPlainObject(out[k])) out[k] = Object.fromEntries(Object.entries(out[k] as Obj).map(([p, x]) => [p, overlayAnnotations(x, v[p])]));
    else if ((k === 'items' || k === 'additionalProperties') && k in out) out[k] = overlayAnnotations(out[k], v);
  }
  return out;
}

/** Entity field with annotations unified: the widest validation keywords plus the most frequent definition's annotations. */
function unifiedField(defs: unknown[]): unknown {
  const freq = new Map<string, { d: unknown; n: number }>();
  for (const d of defs) { const k = canonicalJson(sortedProps(d)); const f = freq.get(k) ?? { d, n: 0 }; f.n++; freq.set(k, f); }
  const top = [...freq.values()].sort((a, b) => b.n - a.n)[0]!.d;
  return overlayAnnotations(entityField(defs.map(stripAnnotations)), top);
}

/** Entity field definition that every payload's definition can be expressed against exactly. */
function entityField(defs: unknown[]): unknown {
  const w = widest(defs);
  if (defs.every((d) => exactField(w, d))) return w;
  if (defs.every(isPlainObject)) {
    const common: Obj = {};
    for (const k of Object.keys(defs[0] as Obj)) if ((defs as Obj[]).every((d) => k in d && sameSchema(d[k], (defs[0] as Obj)[k]))) common[k] = clone((defs[0] as Obj)[k]);
    if (defs.every((d) => exactField(common, d))) return common;
  }
  return {};
}

function conflictKind(defs: unknown[]): Conflict['kind'] {
  const objs = defs.filter(isPlainObject) as Obj[];
  if (objs.length !== defs.length) return 'other';
  const types = new Set(objs.map((d) => canonicalJson(typeList(d.type).sort())));
  if (types.size > 1) return 'type';
  const keys = new Set<string>();
  for (const d of objs) for (const k of Object.keys(d)) if (!objs.every((x) => sameSchema(x[k], d[k]))) keys.add(k);
  if ([...keys].every((k) => k === 'default')) return 'default';
  if (keys.has('items')) return 'items';
  if (keys.has('properties') || keys.has('anyOf') || keys.has('oneOf') || keys.has('allOf')) return 'nested';
  const tight = new Set([...FOLD_MIN, ...FOLD_MAX, 'enum', 'pattern', 'format', 'multipleOf', 'const', 'uniqueItems', 'default']);
  return [...keys].every((k) => tight.has(k)) ? 'tightening' : 'other';
}

function relPath(from: RepoPath, to: RepoPath): string {
  const a = from.split('/').slice(0, -1), b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  const up = a.length - i;
  return (up ? '../'.repeat(up) : './') + b.slice(i).join('/');
}

function resolveRel(from: RepoPath, ref: string): RepoPath {
  const parts = from.split('/').slice(0, -1);
  for (const seg of ref.split('#')[0]!.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  return parts.join('/');
}

function refsIn(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) { for (const x of v) refsIn(x, out); return out; }
  if (!isPlainObject(v)) return out;
  for (const [k, x] of Object.entries(v)) {
    if ((k === '$ref' || k === 'externalValue') && typeof x === 'string') out.push(x);
    else if (k === 'mapping' && isPlainObject(x)) { for (const m of Object.values(x)) if (typeof m === 'string' && (m.includes('/') || m.endsWith('.yaml'))) out.push(m); }
    else refsIn(x, out);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// inference

interface Cluster {
  id: number;
  /** resource path (literal route segments) the cluster was found in */
  folder: string;
  hint: string;
  occ: number[];
  name?: string;
  kind?: 'resource' | 'value' | 'none';
  top: boolean;
}

interface Entity {
  cluster: Cluster;
  name: string;
  kind: 'resource' | 'value';
  dir: RepoPath;
  file: RepoPath;
  top: Obj;
  fields: Map<string, unknown>;
  embeddedFields: Set<string>;
  relations: Record<string, string>;
  readOnly: string[];
  responseOnly: string[];
}

/** Infer the entity model of a copy-based tree. */
export async function inferEntities(tree: Tree, opts: InferOptions = {}): Promise<InferenceResult> {
  const d = await discoverPayloads(tree, opts.maxExpansionsPerBody !== undefined ? { maxExpansionsPerBody: opts.maxExpansionsPerBody } : {});
  const { bodies, occurrences } = d;
  const J = opts.jaccard ?? 0.5;
  const unify = opts.annotations === 'unify';
  const occ = (i: number) => occurrences[i]!;
  const bodyOf = (o: Occurrence) => bodies[o.body]!;
  const fieldsOf = (o: Occurrence) => new Set(Object.keys(props(o.schema)));
  /** literal segments of a resource path */
  const segs = (resource: string) => resource.split('/').filter((x) => x);

  // --- clustering (R1)
  const clusters: Cluster[] = [];
  const byKey = new Map<string, Cluster>();
  for (const o of occurrences) {
    if (o.role === 'nested') continue;
    const b = bodyOf(o);
    const key = `${b.resource}|${o.hint}`;
    let c = byKey.get(key);
    if (!c) { c = { id: clusters.length, folder: b.resource, hint: o.hint, occ: [], top: true }; clusters.push(c); byKey.set(key, c); }
    c.occ.push(o.id);
  }
  const union = (c: Cluster) => { const s = new Set<string>(); for (const i of c.occ) for (const f of fieldsOf(occ(i))) s.add(f); return s; };
  // action folders join the parent folder's cluster (rules/adjustment/validate -> rules/adjustment)
  for (const c of [...clusters].sort((a, b) => codePointCompare(b.folder, a.folder))) {
    const s = segs(c.folder);
    if (!ACTION_SEGMENT.test(s[s.length - 1] ?? '') || !c.occ.length) continue;
    for (let up = c.folder.slice(0, c.folder.lastIndexOf('/')); up.includes('/'); up = up.slice(0, up.lastIndexOf('/'))) {
      const cand = clusters.filter((x) => x.folder === up && x.occ.length && x !== c);
      const best = cand.map((x) => ({ x, j: jaccard(union(c), union(x)) })).sort((p, q) => q.j - p.j)[0];
      if (best && best.j >= J) { best.x.occ.push(...c.occ); c.occ = []; break; }
    }
  }
  // embedded payloads
  const nestedClusters: Cluster[] = [];
  for (const o of occurrences) {
    if (o.role !== 'nested') continue;
    const f = fieldsOf(o);
    const tops = clusters.filter((c) => c.occ.length && c.hint === o.hint);
    const best = tops.map((x) => { const u = union(x); return { x, j: jaccard(f, u), sub: [...f].every((k) => u.has(k)) }; }).sort((p, q) => q.j - p.j || codePointCompare(p.x.folder, q.x.folder))[0];
    if (best && (best.sub || best.j >= 0.3)) { best.x.occ.push(o.id); continue; }
    const ns = nestedClusters.filter((c) => c.hint === o.hint).map((x) => ({ x, j: jaccard(f, union(x)) })).sort((p, q) => q.j - p.j)[0];
    if (ns && ns.j >= J) { ns.x.occ.push(o.id); continue; }
    const c: Cluster = { id: clusters.length + nestedClusters.length, folder: bodyOf(o).resource, hint: o.hint, occ: [o.id], top: false };
    nestedClusters.push(c);
  }
  const all = [...clusters, ...nestedClusters].filter((c) => c.occ.length);
  for (const c of all) c.occ.sort((a, b) => a - b);

  // --- entity-likeness (R7)
  for (const c of all) {
    const os = c.occ.map(occ);
    const hasId = os.some((o) => 'id' in props(o.schema));
    const ops = new Set(os.map((o) => bodyOf(o).operationId));
    const positions = new Set(os.map((o) => bodyOf(o).position));
    c.kind = hasId ? 'resource' : ops.size >= 2 || positions.size === 2 ? 'value' : 'none';
  }
  const entityClusters = all.filter((c) => c.kind !== 'none');

  // --- names (unique, not colliding with existing schema names)
  const taken = new Set<string>([...tree.schemas.keys()]);
  const baseName = (c: Cluster) => pascal(c.hint) || 'Entity';
  const counts = new Map<string, number>();
  for (const c of entityClusters) counts.set(baseName(c), (counts.get(baseName(c)) ?? 0) + 1);
  for (const c of [...entityClusters].sort((a, b) => codePointCompare(a.folder, b.folder) || a.id - b.id)) {
    const base = baseName(c);
    let n = base;
    if ((counts.get(base) ?? 0) > 1 || taken.has(n)) {
      const s = segs(c.folder).filter((x) => !/^v\d+$/.test(x));
      let hintIdx = s.length;
      for (let i = s.length - 1; i >= 0; i--) if (hintOf(s[i]!) === c.hint) { hintIdx = i; break; }
      // qualifiers: the folder segments after the hint's segment (rules/adjustment -> AdjustmentRule), then before it
      const cands: string[] = [];
      for (let k = hintIdx + 1; k <= s.length - 1; k++) cands.push(pascal(s.slice(hintIdx + 1, k + 1).map((x) => hintOf(x)).join('-')) + base);
      for (let k = Math.min(hintIdx, s.length) - 1; k >= 0; k--) cands.push(pascal(s.slice(k, Math.min(hintIdx, s.length)).map((x) => hintOf(x)).join('-')) + base);
      n = cands.find((x) => !taken.has(x)) ?? cands[cands.length - 1] ?? base;
      const stem = n;
      for (let i = 2; taken.has(n); i++) n = `${stem}${i}`;
    }
    c.name = n;
    taken.add(n);
  }

  // --- which occurrences are extracted (decided bottom-up after verification); start with all entity occurrences
  const extracted = new Set<number>(entityClusters.flatMap((c) => c.occ));
  const clusterOf = new Map<number, Cluster>();
  for (const c of entityClusters) for (const i of c.occ) clusterOf.set(i, c);
  /** occurrence by `<body>|<pointer in the flattened body>` */
  const childAt = new Map<string, number>();
  for (const o of occurrences) childAt.set(`${o.body}|${o.at}`, o.id);
  const children = new Map<number, Occurrence[]>();
  for (const o of occurrences) if (o.parent !== undefined) children.set(o.parent, [...(children.get(o.parent) ?? []), o]);

  /** Embedded fields of an occurrence: properties that hold extracted occurrences. */
  const embeddedFieldsOf = (o: Occurrence) => new Set((children.get(o.id) ?? []).filter((c) => extracted.has(c.id)).map((c) => c.parentField!));

  /** annotation unifications actually applied (unify mode): the planned annotation changes of the migration */
  let unified: { entity: string; field: string; occurrence: number }[] = [];
  // build entities; occurrences that do not verify are dropped from `extracted` and the entity is rebuilt (fixpoint)
  let entities = new Map<Cluster, Entity>();
  const views = new Map<number, { override: Obj; viewName?: string }>();
  for (let round = 0; round < 64; round++) {
    entities = new Map();
    views.clear();
    unified = [];
    let changed = false;
    for (const o of occurrences) if (extracted.has(o.id) && o.parent !== undefined && !extracted.has(o.parent)) { extracted.delete(o.id); changed = true; }
    for (const c of entityClusters) {
      const os = c.occ.filter((i) => extracted.has(i)).map(occ);
      if (!os.length) continue;
      const embedded = new Set<string>();
      for (const o of os) for (const f of embeddedFieldsOf(o)) embedded.add(f);
      // field order: the payload with most fields first
      const order: string[] = [];
      for (const o of [...os].sort((a, b) => Object.keys(props(b.schema)).length - Object.keys(props(a.schema)).length || a.id - b.id)) for (const f of Object.keys(props(o.schema))) if (!embedded.has(f) && !order.includes(f)) order.push(f);
      const fields = new Map<string, unknown>();
      for (const f of order) {
        const defs = os.filter((o) => f in props(o.schema)).map((o) => props(o.schema)[f]);
        fields.set(f, unify ? unifiedField(defs) : entityField(defs));
      }
      const top: Obj = {};
      for (const k of Object.keys(os[0]!.schema)) {
        if (ENTITY_TOP_EXCLUDED.has(k) || k.startsWith('x-')) continue;
        if (os.every((o) => k in o.schema && sameSchema(o.schema[k], os[0]!.schema[k]))) top[k] = clone(os[0]!.schema[k]);
      }
      const dir = tree.repo(`model/${c.name}`);
      const e: Entity = { cluster: c, name: c.name!, kind: c.kind as 'resource' | 'value', dir, file: `${dir}/${c.name}.yaml`, top, fields, embeddedFields: embedded, relations: {}, readOnly: [], responseOnly: [] };
      entities.set(c, e);
      for (const o of os) {
        const ov = viewOverride(e, o);
        if (!ov) { extracted.delete(o.id); changed = true; continue; }
        views.set(o.id, { override: ov });
      }
    }
    if (!changed) break;
    if (round === 63) throw new Error('entity inference did not converge');
  }

  /** Override member of a payload's view, or undefined when the view cannot reproduce the payload exactly. */
  function viewOverride(e: Entity, o: Occurrence): Obj | undefined {
    const p = props(o.schema);
    const closed = o.schema.additionalProperties === false;
    const over: Obj = {};
    for (const [k, v] of Object.entries(o.schema)) {
      if (k === 'properties' || k.startsWith('x-aspec-')) continue;
      if (!(k in e.top) || !sameSchema(e.top[k], v)) over[k] = clone(v);
    }
    const oprops: Obj = {};
    for (const [f, def] of e.fields) {
      if (!(f in p)) { oprops[f] = false; continue; }
      const ov = unify ? overrideOf(stripAnnotations(def), stripAnnotations(p[f])) : overrideOf(def, p[f]);
      if (ov !== undefined) oprops[f] = ov;
      else if (closed) oprops[f] = {};
    }
    for (const [f, v] of Object.entries(p)) {
      if (e.fields.has(f)) continue;
      // embedded (extracted descendants become references at emission) or a field another payload embeds
      oprops[f] = clone(v);
    }
    if (Object.keys(oprops).length) over.properties = oprops;
    // ME-007: a required field must not be excluded
    const req = Array.isArray(o.schema.required) ? (o.schema.required as string[]) : [];
    if (req.some((r) => oprops[r] === false)) return undefined;
    // verification: entity ∩ override, exclusions dropped, equals the payload (property order ignored)
    const entitySchema: Obj = { ...clone(e.top), properties: Object.fromEntries([...e.fields].map(([f, s]) => [f, clone(s)])) };
    const n = filterSchema(intersect(entitySchema, over), undefined, { exclusions: 'drop', positions: 'off' });
    if (unify ? !sameSchema(stripFieldAnnotations(n), stripFieldAnnotations(o.schema)) : !sameSchema(n, o.schema)) return undefined;
    if (unify && isPlainObject(n) && isPlainObject(n.properties)) {
      for (const f of Object.keys(p)) if (!sameSchema((n.properties as Obj)[f], p[f])) unified.push({ entity: e.name, field: f, occurrence: o.id });
    }
    return over;
  }

  // --- views: dedupe per entity, names by role
  const viewOf = new Map<number, { entity: Entity; name: string; file: RepoPath }>();
  const viewFiles = new Map<RepoPath, Obj>();
  const viewReport = new Map<Entity, EntityReport['views']>();
  for (const e of [...entities.values()].sort((a, b) => codePointCompare(a.name, b.name))) {
    const groups = new Map<string, Occurrence[]>();
    for (const i of e.cluster.occ) {
      if (!extracted.has(i)) continue;
      const k = viewKey(i);
      groups.set(k, [...(groups.get(k) ?? []), occ(i)]);
    }
    const used = new Set<string>();
    const list: EntityReport['views'] = [];
    for (const [, os] of [...groups].sort((a, b) => a[1][0]!.id - b[1][0]!.id)) {
      let n = roleName(os);
      const stem = n;
      for (let i = 2; used.has(n); i++) n = `${stem}${i}`;
      used.add(n);
      const file = `${e.dir}/views/${n}.yaml`;
      for (const o of os) viewOf.set(o.id, { entity: e, name: n, file });
      list.push({ name: `${e.name}${pascal(n)}`, file, payloads: os.length, operations: [...new Set(os.map((o) => bodyOf(o).operationId))].sort(codePointCompare) });
    }
    viewReport.set(e, list);
  }
  /** Identity of a view: its override plus, recursively, the views of its embedded payloads. */
  function viewKey(i: number, memo = new Map<number, string>()): string {
    const hit = memo.get(i);
    if (hit) return hit;
    const o = occ(i);
    const kids = (children.get(i) ?? []).filter((c) => extracted.has(c.id)).map((c) => `${c.at.slice(o.at.length)}:${clusterOf.get(c.id)!.id}:${viewKey(c.id, memo)}`);
    const k = canonicalJson([views.get(i)!.override, kids]);
    memo.set(i, k);
    return k;
  }
  function roleName(os: Occurrence[]): string {
    const bs = os.map(bodyOf);
    const roles = new Set(os.map((o) => o.role));
    if (bs.every((b) => b.position === 'request')) {
      const ms = new Set(bs.map((b) => b.method));
      return ms.size === 1 ? ({ post: 'create', put: 'update', patch: 'patch' } as Record<string, string>)[[...ms][0]!] ?? 'input' : 'input';
    }
    if (roles.has('nested') && roles.size === 1) return 'embedded';
    if (bs.every((b) => b.position === 'response')) {
      const list = os.every((o) => o.at.includes('/items'));
      if (list) return 'summary';
      if (bs.every((b) => b.method === 'post')) return 'created';
      return 'read';
    }
    return 'model';
  }

  // --- relations and readOnly proposals
  const entityByHint = new Map<string, Entity>();
  for (const e of entities.values()) entityByHint.set(e.cluster.hint.replace(/-/g, ''), e);
  for (const e of entities.values()) {
    for (const f of e.fields.keys()) {
      const m = /^(\w+?)Ids?$/.exec(f);
      if (!m) continue;
      const target = [...entities.values()].find((x) => x.name.toLowerCase() === m[1]!.toLowerCase()) ?? entityByHint.get(m[1]!.toLowerCase());
      if (target && target !== e) e.relations[f] = target.name;
    }
    const os = e.cluster.occ.filter((i) => extracted.has(i)).map(occ);
    const inRequest = new Set<string>(), inResponse = new Set<string>();
    for (const o of os) for (const f of Object.keys(props(o.schema))) (bodyOf(o).position === 'request' ? inRequest : inResponse).add(f);
    if (!os.some((o) => bodyOf(o).position === 'request')) continue;
    for (const f of e.fields.keys()) {
      if (inRequest.has(f) || !inResponse.has(f)) continue;
      if (SERVER_FIELD.test(f)) e.readOnly.push(f);
      else e.responseOnly.push(f);
    }
  }

  // --- emission
  const files = new Map<RepoPath, string>();
  for (const f of tree.files.values()) files.set(f.path, f.text);
  if (!files.has(tree.manifestPath)) {
    const m = await tree.store.read(tree.manifestPath);
    if (m) files.set(tree.manifestPath, new TextDecoder().decode(m));
  }
  const valueOf = new Map<RepoPath, unknown>();
  const viewRef = (from: RepoPath, o: number) => relPath(from, viewOf.get(o)!.file);
  /** Replace extracted occurrences below `at` of a body by view references; shared component refs become file refs. */
  let inlineBranches = 0;
  const rewrite = (b: Body, v: unknown, at: string, from: RepoPath, isRoot: boolean): unknown => {
    if (!isRoot) {
      const id = childAt.get(`${b.index}|${at}`);
      if (id !== undefined && extracted.has(id)) return { $ref: viewRef(from, id) };
    }
    if (Array.isArray(v)) return v.map((x, i) => rewrite(b, x, `${at}/${i}`, from, false));
    if (!isPlainObject(v)) return v;
    const out: Obj = {};
    // a discriminator without an explicit mapping selects branches by component name: a branch that becomes a view
    // reference would add an implicit mapping value (the view's component name), so such branches stay inline
    const implicit = isPlainObject(v.discriminator) && !isPlainObject(v.discriminator.mapping);
    for (const [k, x] of Object.entries(v)) {
      if (implicit && (k === 'oneOf' || k === 'anyOf') && Array.isArray(x)) {
        out[k] = x.map((br, i) => { if (childAt.has(`${b.index}|${at}/${k}/${i}`)) inlineBranches++; return rewrite(b, br, `${at}/${k}/${i}`, from, true); });
        continue;
      }
      if (k === 'discriminator' && isPlainObject(x) && isPlainObject(x.mapping)) { out[k] = { ...x, mapping: rewriteMapping(b, v, x.mapping, at, from) }; continue; }
      if (k === '$ref' && typeof x === 'string' && x.startsWith('#/components/schemas/')) {
        const name = decodeURIComponent(x.slice('#/components/schemas/'.length));
        const target = d.componentFile.get(name);
        out[k] = target ? relPath(from, target) : x;
        continue;
      }
      out[k] = rewrite(b, x, `${at}/${escapePointer(k)}`, from, false);
    }
    return out;
  };
  /**
   * Discriminator mapping values name copy-tree components; in the entity tree each must name the file of the union branch
   * it selects: the branch's view when the branch became one, otherwise the component's own file.
   */
  const rewriteMapping = (b: Body, owner: Obj, mapping: Obj, at: string, from: RepoPath): Obj => {
    const comb = (['oneOf', 'anyOf'] as const).find((c) => Array.isArray(owner[c]));
    const out: Obj = {};
    for (const [k, m] of Object.entries(mapping)) {
      const name = typeof m === 'string' ? decodeURIComponent(m.startsWith('#/components/schemas/') ? m.slice('#/components/schemas/'.length) : m) : undefined;
      if (!name || !d.componentFile.has(name)) { out[k] = m; continue; }
      let target = relPath(from, d.componentFile.get(name)!);
      if (comb) {
        const flat = d.flattenComponent(name);
        const i = (owner[comb] as unknown[]).findIndex((x) => sameSchema(x, flat));
        const id = i >= 0 ? childAt.get(`${b.index}|${at}/${comb}/${i}`) : undefined;
        if (id !== undefined && extracted.has(id)) target = viewRef(from, id);
      }
      out[k] = target;
    }
    return out;
  };
  const stamp = (v: Obj) => (opts.ticket ? { 'x-aspec-rev': { revision: 1, changes: { '1': opts.ticket } }, ...v } : v);
  // entity files
  for (const e of entities.values()) {
    const fieldsOut: Obj = {};
    for (const [f, s] of e.fields) {
      let def = rewrite(bodies[0]!, s, '\u0000', e.file, true) as Obj | unknown;
      if (isPlainObject(def) && e.relations[f]) def = { ...def, 'x-aspec-relation': e.relations[f] };
      if (opts.applyReadOnly && e.readOnly.includes(f) && isPlainObject(def)) def = { ...def, readOnly: true };
      fieldsOut[f] = def;
    }
    const value = stamp({ 'x-aspec-entity': { name: e.name }, ...rewrite(bodies[0]!, e.top, '\u0000', e.file, true) as Obj, properties: fieldsOut });
    valueOf.set(e.file, value);
  }
  // view files (one per distinct override); embedded descendants become references
  const writtenViews = new Set<RepoPath>();
  for (const [i, v] of [...viewOf].sort((a, b) => a[0] - b[0])) {
    if (writtenViews.has(v.file)) continue;
    writtenViews.add(v.file);
    const o = occ(i);
    const b = bodyOf(o);
    const over = views.get(i)!.override;
    const ov = clone(over);
    if (isPlainObject(ov.properties)) {
      for (const [f, s] of Object.entries(ov.properties)) {
        if (s === false || v.entity.fields.has(f)) { ov.properties[f] = rewrite(b, s, '\u0000', v.file, true); continue; }
        ov.properties[f] = rewrite(b, s, `${o.at}/properties/${escapePointer(f)}`, v.file, false);
      }
    }
    const rest = Object.fromEntries(Object.entries(ov).filter(([k]) => k !== 'properties'));
    const member = rewrite(b, rest, '\u0000', v.file, true) as Obj;
    if (isPlainObject(ov.properties)) member.properties = ov.properties;
    const value = { allOf: [{ $ref: relPath(v.file, v.entity.file) }, ...(Object.keys(member).length ? [member] : [])] };
    valueOf.set(v.file, value);
  }
  // operation bodies
  const notEntity: NotEntity[] = [];
  const opValues = new Map<RepoPath, Obj>();
  const localNames = new Set<string>([...tree.schemas.keys(), ...[...entities.values()].map((e) => e.name)]);
  for (const b of bodies) {
    if (b.skipped) { notEntity.push({ operationId: b.operationId, slot: b.slot, at: '', reason: b.skipped as NotEntity['reason'] }); continue; }
    const inBody = occurrences.filter((o) => o.body === b.index);
    for (const o of inBody) {
      if (extracted.has(o.id)) continue;
      if (o.parent !== undefined) continue; // a field of its parent (entity field, or inside a payload reported itself)
      const c = [...entityClusters].find((x) => x.occ.includes(o.id));
      notEntity.push({ operationId: b.operationId, slot: b.slot, at: o.at, reason: c ? 'inexact' : 'not-entity', fields: Object.keys(props(o.schema)) });
    }
    for (const s of d.structural.filter((x) => x.body === b.index && x.reason === 'envelope')) notEntity.push({ operationId: b.operationId, slot: b.slot, at: s.at, reason: 'envelope' });
    if (!inBody.some((o) => extracted.has(o.id))) continue;
    const opv = opValues.get(b.opFile) ?? (clone(tree.file(b.opFile)!.value) as Obj);
    opValues.set(b.opFile, opv);
    const rootId = childAt.get(`${b.index}|`);
    let schema: unknown;
    if (rootId !== undefined && extracted.has(rootId)) schema = { $ref: viewRef(b.opFile, rootId) };
    else if (isPlainObject(b.schema) && isPlainObject(b.schema.properties)) {
      // envelope (or other non-entity object) with view references: a `_schemas/` file of the operation's folder
      let n = `${pascal(b.operationId)}${pascal(b.slot)}`;
      for (let i = 2; localNames.has(n); i++) n = `${pascal(b.operationId)}${pascal(b.slot)}${i}`;
      localNames.add(n);
      const file = tree.manifest.layout.style === 'paths' ? `${b.folder}/_schemas/${n}.yaml` : `${b.folder}/schemas/${n}.yaml`;
      valueOf.set(file, rewrite(b, b.schema, '', file, true));
      schema = { $ref: relPath(b.opFile, file) };
    } else schema = rewrite(b, b.schema, '', b.opFile, true);
    setAt(opv, b.filePointer, schema);
  }
  for (const [p, v] of opValues) valueOf.set(p, v);
  if (opts.ticket) for (const op of tree.operations.values()) if (op.file) valueOf.set(op.file, stamp((valueOf.get(op.file) ?? clone(tree.file(op.file)!.value)) as Obj));

  // serialize new and changed files
  const kindOf = (p: RepoPath) => {
    const f = tree.file(p);
    if (f) return f.kind;
    if (p.includes('/model/') || p.startsWith('model/')) return p.includes('/views/') ? 'entity-view' : 'entity';
    return 'local-schema';
  };
  for (const [p, v] of [...valueOf].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const header = tree.file(p)?.header;
    files.set(p, serializeValue(v, rootContextForKind(kindOf(p)), header ?? {}));
  }

  // garbage-collect `_schemas/` files nothing references any more; drop copy links to removed files
  gcLocalSchemas(tree, files, valueOf);

  // --- report
  const report = buildReport();
  return { files, report, discovery: d };

  function buildReport(): InferenceReport {
    const ops = (os: Occurrence[]) => [...new Set(os.map((o) => bodyOf(o).operationId))].sort(codePointCompare);
    const conflicts: Conflict[] = [];
    const annotationDrift: InferenceReport['annotationDrift'] = [];
    for (const e of [...entities.values()].sort((a, b) => codePointCompare(a.name, b.name))) {
      const os = e.cluster.occ.filter((i) => extracted.has(i)).map(occ);
      for (const f of e.fields.keys()) {
        const groups = new Map<string, { schema: unknown; os: Occurrence[] }>();
        for (const o of os) {
          if (!(f in props(o.schema))) continue;
          const s = props(o.schema)[f];
          const k = canonicalJson(sortedProps(stripAnnotations(s)));
          const g = groups.get(k) ?? { schema: s, os: [] };
          g.os.push(o);
          groups.set(k, g);
        }
        const docs = new Set(os.filter((o) => f in props(o.schema)).map((o) => canonicalJson(sortedProps(docProjection(props(o.schema)[f])))));
        if (docs.size > 1) annotationDrift.push({ entity: e.name, field: f, variants: docs.size });
        if (groups.size < 2) continue;
        const defs = [...groups.values()];
        const kind = conflictKind(defs.map((g) => stripAnnotations(g.schema)));
        conflicts.push({ entity: e.name, field: f, kind, decision: kind !== 'tightening', definitions: defs.map((g) => ({ schema: g.schema, operations: ops(g.os) })) });
      }
    }
    // EMD §2 folder metric: top-level payloads (envelopes unwrapped), per resource folder
    const folderConflicts: InferenceReport['folderConflicts'] = [];
    const byFolder = new Map<string, Occurrence[]>();
    // EMD §2 counted the payloads at body roots and in envelopes; embedded objects are compared as part of their parent
    for (const o of occurrences) { if (o.role === 'nested') continue; const b = bodyOf(o); byFolder.set(b.resource, [...(byFolder.get(b.resource) ?? []), o]); }
    let propDefs = 0;
    const distinct = new Set<string>();
    for (const [folder, os] of [...byFolder].sort((a, b) => codePointCompare(a[0], b[0]))) {
      const fieldDefs = new Map<string, Map<string, { schema: unknown; os: Occurrence[] }>>();
      for (const o of os) {
        for (const [f, s] of Object.entries(props(o.schema))) {
          propDefs++;
          const k = canonicalJson(sortedProps(stripAnnotations(s)));
          distinct.add(`${f}|${k}`);
          const m = fieldDefs.get(f) ?? new Map();
          const g = m.get(k) ?? { schema: s, os: [] };
          g.os.push(o);
          m.set(k, g);
          fieldDefs.set(f, m);
        }
      }
      for (const [f, m] of fieldDefs) {
        if (m.size < 2) continue;
        const defs = [...m.values()];
        folderConflicts.push({ folder, field: f, kind: conflictKind(defs.map((g) => stripAnnotations(g.schema))), definitions: defs.map((g) => ({ schema: g.schema, operations: ops(g.os) })) });
      }
    }
    const embedded: EmbeddedCase[] = [];
    for (const o of occurrences) {
      if (o.parent === undefined || !extracted.has(o.id) || !extracted.has(o.parent)) continue;
      const pe = viewOf.get(o.parent)!.entity;
      const rel = o.at.slice(occ(o.parent).at.length);
      const form: EmbeddedCase['form'] = /\/(anyOf|oneOf)\//.test(rel) ? 'combinator' : rel.includes('/items') ? 'array' : 'object';
      const v = viewOf.get(o.id)!;
      const view = `${v.entity.name}${pascal(v.name)}`;
      const prev = embedded.find((x) => x.parentEntity === pe.name && x.field === o.parentField && x.view === view && x.form === form);
      if (prev) { prev.operations = [...new Set([...prev.operations, bodyOf(o).operationId])].sort(codePointCompare); continue; }
      embedded.push({ parentEntity: pe.name, field: o.parentField!, form, view, operations: [bodyOf(o).operationId] });
    }
    const lines = (pred: (p: string) => boolean, m: Map<RepoPath, string>) => [...m].filter(([p]) => pred(p)).reduce((n, [, t]) => n + t.split('\n').length - 1, 0);
    const before = new Map([...tree.files.values()].map((f) => [f.path, f.text] as [string, string]));
    const isLocal = isLocalSchemaPath;
    const isModel = (p: string) => p.startsWith(tree.repo('model/'));
    const isOp = (p: string) => tree.file(p)?.kind === 'operation';
    const ents = [...entities.values()].sort((a, b) => codePointCompare(a.name, b.name));
    const reordered = [...extracted].filter((i) => {
      const o = occ(i);
      const e = viewOf.get(i)!.entity;
      const order = [...e.fields.keys()].filter((f) => f in props(o.schema));
      const own = Object.keys(props(o.schema)).filter((f) => e.fields.has(f));
      return order.join('|') !== own.join('|');
    }).length;
    const left = notEntity.filter((n) => n.reason === 'not-entity' || n.reason === 'inexact').length;
    return {
      counts: {
        bodies: bodies.length, jsonBodies: bodies.filter((b) => !b.skipped).length, payloads: occurrences.length, payloadsAsViews: extracted.size, payloadsLeft: left,
        entities: ents.length, resourceEntities: ents.filter((e) => e.kind === 'resource').length, valueEntities: ents.filter((e) => e.kind === 'value').length, views: writtenViews.size,
        localSchemasBefore: [...before.keys()].filter(isLocal).length, localSchemasAfter: [...files.keys()].filter(isLocal).length, envelopes: d.structural.filter((s) => s.reason === 'envelope').length,
        propertyDefinitionsBefore: propDefs, distinctPropertyDefinitionsBefore: distinct.size, entityFieldDefinitions: ents.reduce((n, e) => n + e.fields.size, 0),
        propertyDefinitionsAll: occurrences.reduce((n, o) => n + Object.keys(props(o.schema)).length, 0),
        linesBefore: { localSchemas: lines(isLocal, before), operations: lines(isOp, before), model: 0 },
        linesAfter: { localSchemas: lines(isLocal, files), operations: lines(isOp, files), model: lines(isModel, files) },
        reorderedPayloads: reordered,
        folderConflicts: folderConflicts.length, folderConflictFolders: new Set(folderConflicts.map((c) => c.folder)).size,
        discriminatorInlineBranches: inlineBranches,
        topLevelPayloads: occurrences.filter((o) => o.role !== 'nested').length,
        topLevelAsViews: occurrences.filter((o) => o.role !== 'nested' && extracted.has(o.id)).length,
        schemaLinesBefore: lines(isLocal, before) + bodyLines((p) => tree.file(p)?.value, [...before.keys()].filter(isOp)),
        schemaLinesAfter: lines(isLocal, files) + lines(isModel, files) + bodyLines((p) => valueOf.get(p) ?? tree.file(p)?.value, [...files.keys()].filter(isOp)),
      },
      entities: ents.map((e) => ({ name: e.name, kind: e.kind, folders: [...new Set(e.cluster.occ.map((i) => bodyOf(occ(i)).resource))].sort(codePointCompare), fields: [...e.fields.keys()], views: viewReport.get(e) ?? [], relations: e.relations, readOnlyCandidates: e.readOnly, responseOnlyNotReadOnly: e.responseOnly })),
      conflicts,
      folderConflicts,
      embedded: embedded.sort((a, b) => codePointCompare(`${a.parentEntity}|${a.field}|${a.view}`, `${b.parentEntity}|${b.field}|${b.view}`)),
      notEntity: notEntity.sort((a, b) => codePointCompare(`${a.operationId}|${a.slot}|${a.at}`, `${b.operationId}|${b.slot}|${b.at}`)),
      annotationDrift,
      positionDrops: (() => {
        const out: InferenceReport['positionDrops'] = [];
        const seen = new Set<string>();
        for (const i of [...extracted].sort((a, b) => a - b)) {
          const o = occ(i);
          const b = bodyOf(o);
          const kw = b.position === 'request' ? 'readOnly' : 'writeOnly';
          for (const [f, x] of Object.entries(props(o.schema))) {
            if (!isPlainObject(x) || x[kw] !== true) continue;
            const k = `${b.operationId}|${b.slot}|${f}`;
            if (!seen.has(k)) { seen.add(k); out.push({ operationId: b.operationId, slot: b.slot, field: f, keyword: kw }); }
          }
        }
        return out;
      })(),
      annotationChanges: (() => {
        const m = new Map<string, { entity: string; field: string; operations: Set<string> }>();
        for (const u of unified) {
          if (!extracted.has(u.occurrence)) continue;
          const k = `${u.entity}|${u.field}`;
          const x = m.get(k) ?? { entity: u.entity, field: u.field, operations: new Set<string>() };
          x.operations.add(bodyOf(occ(u.occurrence)).operationId);
          m.set(k, x);
        }
        return [...m.values()].sort((a, b) => codePointCompare(`${a.entity}|${a.field}`, `${b.entity}|${b.field}`)).map((x) => ({ entity: x.entity, field: x.field, operations: [...x.operations].sort(codePointCompare) }));
      })(),
    };
  }
}

/** Lines of every media-type schema (request bodies, responses) of the given operation files, serialized canonically. */
function bodyLines(valueOf: (p: RepoPath) => unknown, ops: RepoPath[]): number {
  let n = 0;
  const media = (c: unknown) => { if (isPlainObject(c)) for (const m of Object.values(c)) if (isPlainObject(m) && m.schema !== undefined) n += serializeValue(m.schema, 'Schema').split('\n').length - 1; };
  for (const p of ops) {
    const v = valueOf(p);
    if (!isPlainObject(v)) continue;
    if (isPlainObject(v.requestBody)) media(v.requestBody.content);
    if (isPlainObject(v.responses)) for (const r of Object.values(v.responses)) if (isPlainObject(r)) media(r.content);
  }
  return n;
}

/** Folder-local schema files of either layout (`…/_schemas/X.yaml`, `operations/<op>/schemas/X.yaml`). */
const isLocalSchemaPath = (p: string) => p.includes('/_schemas/') || /(^|\/)operations\/[^/]+\/schemas\//.test(p);

function setAt(root: Obj, pointer: string, value: unknown): void {
  const segs = parsePointer(pointer);
  let cur: unknown = root;
  for (const s of segs.slice(0, -1)) cur = (cur as Obj)[s];
  (cur as Obj)[segs[segs.length - 1]!] = value;
}

/** Remove `_schemas/` files that are not reachable from any operation, root or model file; fix copy links. */
function gcLocalSchemas(tree: Tree, files: Map<RepoPath, string>, valueOf: Map<RepoPath, unknown>): RepoPath[] {
  const value = (p: RepoPath) => (valueOf.has(p) ? valueOf.get(p) : tree.file(p)?.value);
  const isLocal = isLocalSchemaPath;
  const roots = [...files.keys()].filter((p) => !isLocal(p) && p.endsWith('.yaml'));
  const seen = new Set<RepoPath>();
  const stack = [...roots];
  while (stack.length) {
    const p = stack.pop()!;
    if (seen.has(p)) continue;
    seen.add(p);
    for (const r of refsIn(value(p))) {
      if (/^[a-z]+:/i.test(r) || r.startsWith('#')) continue;
      const t = resolveRel(p, r);
      if (files.has(t) && !seen.has(t)) stack.push(t);
    }
  }
  const removed = [...files.keys()].filter((p) => isLocal(p) && !seen.has(p)).sort(codePointCompare);
  const gone = new Set(removed);
  for (const p of removed) files.delete(p);
  for (const [p, text] of files) {
    if (!isLocal(p)) continue;
    const { header, body } = splitHeader(text);
    const keep = header.links.filter((l) => !gone.has(resolveRel(p, l.target)));
    if (keep.length === header.links.length) continue;
    files.set(p, renderHeader({ comments: header.comments, links: keep, malformed: header.malformed }) + body);
  }
  return removed;
}

