/**
 * Breaking changes as `v<n+1>` endpoints (EMD §13.4, task E-56).
 *
 * `versionEndpoint(head, endpoints, { baseline })` gives each endpoint a successor in the next API version: new route
 * from the version segment (step 1), a copy of the operation file and the folder files it needs (`_schemas/`,
 * `_examples/`, step 2), the branch's edits moved from the old endpoint to the copy (step 3: breaking entity changes are
 * split into a non-breaking entity change plus `views/v2/` views and `v1` pins, the five view-expressible rows; type
 * changes and renames need `forkEntity`), supersede links and `deprecated` (step 4), and the equality proof that every
 * endpoint of the baseline still resolves as before (step 5).
 *
 * Everything works on `TreeState` values (src/change/state.ts); paths are tree-relative. Without `baseline` the call is
 * the plain intent (copy and link, nothing restored or split), which is what a delta replay re-executes (EMD §13.5).
 */
import { posix } from 'node:path';
import { canonicalJson, clone, codePointCompare, deepEqual, isPlainObject, sha256 } from '../util/canon.ts';
import { classifyModel, parseRoute, type Route, type TreeFileKind } from '../layout/tree.ts';
import { routeFolder } from '../layout/paths.ts';
import { pathOperationId, resourceOperationId } from '../layout/naming.ts';
import { buildRootIndex, rootIndexEnabled, INDEX_KEYS } from '../layout/rootIndex.ts';
import { cloneState, kindOfPath, repoPathOf, stateDigest, stateToFiles, type TreeState } from '../change/state.ts';
import { MemoryStore } from '../store/store.ts';
import { loadTree, type Tree } from '../layout/tree.ts';
import { endpointsOfDoc, type ResolvedEndpoint } from './resolve.ts';
import { bundleTree } from '../bundle/bundle.ts';
import { buildModel } from '../compare/model.ts';
import { classifyChanges } from '../compare/classify.ts';
import type { Change } from '../compare/types.ts';
import { stringify as yamlStringify } from 'yaml';

type Obj = Record<string, unknown>;

// ---------------------------------------------------------------------------------------------------------------
// state helpers (exported: delta, rebase and re-import use them)

/** Manifest text of a state (the manifest object as YAML; `treeOfState` needs text). */
export function manifestTextOf(s: TreeState): string {
  return yamlStringify(JSON.parse(JSON.stringify(s.manifest)));
}

/** Load a state as a `Tree`. */
export async function treeOf(s: TreeState): Promise<Tree> {
  return loadTree(new MemoryStore(stateToFiles(s, manifestTextOf(s))));
}

/** Resolve a relative file reference (`../x.yaml#/a`) from a tree-relative file; the fragment is dropped. */
export function resolveRef(fromFile: string, ref: string): string | undefined {
  if (ref.startsWith('#') || /^[a-z]+:/i.test(ref)) return undefined;
  const hash = ref.indexOf('#');
  const p = hash < 0 ? ref : ref.slice(0, hash);
  if (!p) return undefined;
  const r = posix.normalize(posix.join(posix.dirname(fromFile), p));
  return r.startsWith('../') ? undefined : r;
}

/** A relative reference from one tree-relative file to another (`./x.yaml` or `../y/z.yaml`). */
export function relRef(fromFile: string, toFile: string): string {
  const r = posix.relative(posix.dirname(fromFile), toFile);
  return r.startsWith('.') ? r : `./${r}`;
}

/** Every `$ref` string (and discriminator mapping file reference) of a value. */
export function refsOf(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) { for (const x of v) refsOf(x, out); return out; }
  if (!isPlainObject(v)) return out;
  for (const [k, x] of Object.entries(v)) {
    if (k === '$ref' && typeof x === 'string') out.push(x);
    else if (k === 'mapping' && isPlainObject(x)) { for (const m of Object.values(x)) if (typeof m === 'string' && /\.ya?ml/.test(m)) out.push(m); }
    else refsOf(x, out);
  }
  return out;
}

/** Files reachable from `file` through file references (the file itself included). */
export function refClosure(s: TreeState, file: string): Set<string> {
  const seen = new Set<string>();
  const work = [file];
  while (work.length) {
    const f = work.pop()!;
    if (seen.has(f)) continue;
    const v = s.files.get(f)?.value;
    if (v === undefined) continue;
    seen.add(f);
    for (const r of refsOf(v)) { const t = resolveRef(f, r); if (t && !seen.has(t)) work.push(t); }
  }
  return seen;
}

/** Copy a value written at `fromFile` to `toFile`: every relative reference is re-targeted (`mapTarget`) and re-relativized. */
export function moveRefs(v: unknown, fromFile: string, toFile: string, mapTarget: (target: string) => string = (t) => t): unknown {
  const fix = (ref: string): string => {
    const t = resolveRef(fromFile, ref);
    if (!t) return ref;
    const hash = ref.indexOf('#');
    return relRef(toFile, mapTarget(t)) + (hash < 0 ? '' : ref.slice(hash));
  };
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (!isPlainObject(x)) return x;
    const o: Obj = {};
    for (const [k, c] of Object.entries(x)) {
      if (k === '$ref' && typeof c === 'string') o[k] = fix(c);
      else if (k === 'mapping' && isPlainObject(c)) o[k] = Object.fromEntries(Object.entries(c).map(([mk, mv]) => [mk, typeof mv === 'string' && /\.ya?ml/.test(mv) ? fix(mv) : mv]));
      else o[k] = walk(c);
    }
    return o;
  };
  return walk(v);
}

/** Operations of a state: route key (`GET /api/v1/x/{id}`) → file, route, operationId. */
export interface StateOperation { key: string; file: string; route: Route; operationId: string }
export function operationsOf(s: TreeState): Map<string, StateOperation> {
  const out = new Map<string, StateOperation>();
  for (const [file, f] of [...s.files].sort((a, b) => codePointCompare(a[0], b[0]))) {
    if (f.kind !== 'operation') continue;
    const route = parseRoute(f.value);
    if (!route) continue;
    out.set(routeKeyOf(route), { key: routeKeyOf(route), file, route, operationId: operationIdOfFile(s, file) });
  }
  return out;
}
export function routeKeyOf(r: Route): string { return r.kind === 'path' ? `${r.method.toUpperCase()} ${r.path}` : `webhook ${r.method.toUpperCase()} ${r.name}`; }
function operationIdOfFile(s: TreeState, file: string): string {
  if (s.manifest.layout.style === 'paths') return posix.basename(file, '.yaml');
  const m = /^operations\/([^/]+)\/operation\.yaml$/.exec(file);
  return m ? m[1]! : posix.basename(file, '.yaml');
}

/** Tree-relative folder of an operation file's local files, and the local file kinds per layout. */
function opFolder(s: TreeState, file: string): string { return posix.dirname(file); }
function isLocalOf(s: TreeState, opFile: string, other: string): boolean {
  const dir = opFolder(s, opFile);
  if (s.manifest.layout.style === 'paths') return other.startsWith(`${dir}/_schemas/`) || other.startsWith(`${dir}/_examples/`);
  return other.startsWith(`${dir}/`) && other !== opFile;
}

/** Recompute the root index of a state when the layout has one (decision 55). */
export function refreshRootIndex(s: TreeState): void {
  if (!rootIndexEnabled(s.manifest.layout)) return;
  const root = s.files.get('openapi.yaml');
  if (!root || !isPlainObject(root.value)) return;
  const ops = [...operationsOf(s).values()].map((o) => ({ file: repoPathOf(s, o.file), route: o.route }));
  const idx = buildRootIndex(repoPathOf(s, 'openapi.yaml'), ops);
  const v: Obj = { ...root.value };
  for (const k of INDEX_KEYS) { if (idx[k]) v[k] = idx[k]; else delete v[k]; }
  root.value = v;
}

function setFile(s: TreeState, file: string, value: unknown, kind?: TreeFileKind): void {
  s.files.set(file, { kind: kind ?? kindOfPath(s, file), value });
}

// ---------------------------------------------------------------------------------------------------------------
// step 1: the new route

export interface VersionPolicy {
  /** first path segment matching this gives the version number (default `^v(\d+)$`) */
  versionPattern?: RegExp;
  /** where to insert a version segment into a path that has none (e.g. `/api`) */
  unversionedPrefix?: string;
}

export type VersionFindingCode =
  | 'no-version-segment' | 'target-exists' | 'unknown-endpoint' | 'fork-required' | 'shared-change' | 'not-view-expressible' | 'proof-failed';

export interface VersionFinding { code: VersionFindingCode; endpoint?: string; file?: string; detail: string; hint?: string }

/** New path of a route for version `to` (default: current + 1). */
export function versionedPath(path: string, opts: VersionPolicy & { to?: number } = {}): { path: string; from?: number; to: number } | { error: VersionFinding } {
  const pat = opts.versionPattern ?? /^v(\d+)$/;
  const segs = path.split('/');
  const i = segs.findIndex((x) => pat.test(x));
  if (i < 0) {
    if (opts.unversionedPrefix === undefined) {
      return { error: { code: 'no-version-segment', detail: `path ${path} has no version segment`, hint: 'set change.unversionedPrefix (for example /api) to say where the version segment is inserted' } };
    }
    const prefix = opts.unversionedPrefix.replace(/\/$/, '');
    if (prefix && !(path === prefix || path.startsWith(prefix + '/'))) return { error: { code: 'no-version-segment', detail: `path ${path} is not under change.unversionedPrefix ${prefix}` } };
    const to = opts.to ?? 2;
    return { path: `${prefix}/v${to}${path.slice(prefix.length)}`, to };
  }
  const from = Number(pat.exec(segs[i]!)![1]);
  const to = opts.to ?? from + 1;
  segs[i] = segs[i]!.replace(String(from), String(to));
  return { path: segs.join('/'), from, to };
}

/** New operationId: the generated rule when the old id followed it, else the `V<n>` token replaced (or `V<to>` appended). */
export function versionedOperationId(oldId: string, method: string, oldPath: string, newPath: string, from: number | undefined, to: number): string {
  if (oldId === resourceOperationId(method, oldPath)) return resourceOperationId(method, newPath);
  if (oldId === pathOperationId(method, oldPath)) return pathOperationId(method, newPath);
  if (from !== undefined) {
    const re = new RegExp(`V${from}(?=[A-Z]|$)`);
    if (re.test(oldId)) return oldId.replace(re, `V${to}`);
  }
  return `${oldId}V${to}`;
}

/** A baseline operation value with the head's derived links (deprecation, supersede links) kept. */
function keepLinks(baseValue: unknown, headValue: unknown): Obj {
  const v = clone(baseValue) as Obj;
  const h = headValue as Obj;
  for (const k of ['deprecated', 'x-aspec-superseded-by', 'x-aspec-supersedes']) { if (h[k] !== undefined) v[k] = clone(h[k]); else delete v[k]; }
  return v;
}

/** A name with its `V<from>` token replaced by `V<to>`, or `V<to>` appended. */
export function versionedName(name: string, from: number | undefined, to: number): string {
  if (from !== undefined) {
    const re = new RegExp(`V${from}(?=[A-Z]|$)`);
    if (re.test(name)) return name.replace(re, `V${to}`);
  }
  return `${name}V${to}`;
}

// ---------------------------------------------------------------------------------------------------------------
// entity split (step 3)

const ANNOTATIONS = new Set(['description', 'title', 'example', 'examples', 'deprecated', '$comment']);
const UPPER = new Set(['maximum', 'exclusiveMaximum', 'maxLength', 'maxItems', 'maxProperties', 'maxContains']);
const LOWER = new Set(['minimum', 'exclusiveMinimum', 'minLength', 'minItems', 'minProperties', 'minContains']);
/** Keywords whose change is not expressible by a view (needs an entity fork). */
const STRUCTURAL = new Set(['$ref', 'items', 'properties', 'allOf', 'oneOf', 'anyOf', 'readOnly', 'writeOnly', 'x-aspec-relation', 'prefixItems']);

export type KeywordChange = { field: string; keyword: string; before: unknown; after: unknown; direction: 'loosen' | 'tighten' | 'both' | 'annotation' };

/** How an entity changed between baseline and head, per field and keyword (EMD §13.4 table rows). */
export interface EntityPlan {
  entity: string;
  file: string;
  removed: string[];
  added: string[];
  keywords: KeywordChange[];
  /** reasons the change needs a fork (type change, rename, structural keyword) */
  fork: string[];
  /** the head entity changed outside `properties` (title, x-aspec-entity…): kept as head */
  other: boolean;
}

const types = (v: unknown): string[] | undefined => typeof v === 'string' ? [v] : Array.isArray(v) && v.every((x) => typeof x === 'string') ? [...v as string[]].sort() : undefined;

function keywordDirection(k: string, b: unknown, a: unknown): KeywordChange['direction'] | 'fork' {
  if (ANNOTATIONS.has(k) || (k.startsWith('x-') && !STRUCTURAL.has(k))) return 'annotation';
  if (STRUCTURAL.has(k)) return 'fork';
  if (k === 'type') {
    const tb = types(b), ta = types(a);
    if (!tb || !ta) return a === undefined ? 'loosen' : b === undefined ? 'tighten' : 'fork';
    if (tb.every((x) => ta.includes(x))) return 'loosen';
    if (ta.every((x) => tb.includes(x))) return 'tighten';
    return 'fork';
  }
  if (b === undefined) return 'tighten';
  if (a === undefined) return 'loosen';
  if ((UPPER.has(k) || LOWER.has(k)) && typeof a === 'number' && typeof b === 'number') return (UPPER.has(k) ? a > b : a < b) ? 'loosen' : 'tighten';
  if (k === 'enum' && Array.isArray(a) && Array.isArray(b)) {
    const ca = a.map((x) => canonicalJson(x)), cb = b.map((x) => canonicalJson(x));
    if (cb.every((x) => ca.includes(x))) return 'loosen';
    if (ca.every((x) => cb.includes(x))) return 'tighten';
  }
  return 'both';
}

/** Keywords in which a view's statement of a field is looser than the entity's (ME-004) or changes its type. */
export function looserKeywords(entityField: Record<string, unknown>, viewField: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const k of Object.keys(viewField).sort(codePointCompare)) {
    if (entityField[k] === undefined || ANNOTATIONS.has(k) || k.startsWith('x-') || deepEqual(entityField[k], viewField[k])) continue;
    const d = keywordDirection(k, entityField[k], viewField[k]);
    if (d === 'loosen' || d === 'fork' || (k === 'type' && d !== 'tighten')) out.push(k);
  }
  return out;
}

/** Field-level plan of an entity change. Renames are detected as a removed and an added field with equal schemas. */
export function planEntity(entity: string, file: string, before: unknown, after: unknown): EntityPlan {
  const pb = isPlainObject(before) && isPlainObject(before.properties) ? before.properties as Obj : {};
  const pa = isPlainObject(after) && isPlainObject(after.properties) ? after.properties as Obj : {};
  const plan: EntityPlan = { entity, file, removed: [], added: [], keywords: [], fork: [], other: false };
  for (const f of Object.keys(pb).sort(codePointCompare)) if (!(f in pa)) plan.removed.push(f);
  for (const f of Object.keys(pa).sort(codePointCompare)) if (!(f in pb)) plan.added.push(f);
  const strip = (v: unknown) => isPlainObject(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => !ANNOTATIONS.has(k))) : v;
  for (const r of plan.removed) {
    const g = plan.added.find((x) => deepEqual(strip(pa[x]), strip(pb[r])));
    if (g) plan.fork.push(`field ${r} renamed to ${g}`);
  }
  for (const f of Object.keys(pb).sort(codePointCompare)) {
    if (!(f in pa) || deepEqual(pb[f], pa[f])) continue;
    const b = pb[f], a = pa[f];
    if (!isPlainObject(b) || !isPlainObject(a)) { plan.fork.push(`field ${f} changed form`); continue; }
    for (const k of [...new Set([...Object.keys(b), ...Object.keys(a)])].sort(codePointCompare)) {
      if (deepEqual(b[k], a[k])) continue;
      const d = keywordDirection(k, b[k], a[k]);
      if (d === 'fork') plan.fork.push(`field ${f} keyword ${k} changed (type or structure)`);
      else plan.keywords.push({ field: f, keyword: k, before: clone(b[k]), after: clone(a[k]), direction: d });
    }
  }
  const rest = (v: unknown) => isPlainObject(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'properties' && k !== 'x-aspec-rev')) : v;
  plan.other = !deepEqual(rest(before), rest(after));
  const rb = rest(before) as Obj, ra = rest(after) as Obj;
  for (const k of [...new Set([...Object.keys(rb ?? {}), ...Object.keys(ra ?? {})])].sort(codePointCompare)) {
    if (deepEqual(rb[k], ra[k]) || ANNOTATIONS.has(k) || k === 'x-aspec-entity') continue;
    plan.fork.push(`entity keyword ${k} changed (not expressible by a view)`);
  }
  return plan;
}

/** The entity value after the split: baseline fields, plus added fields, loosened and annotation keywords from head. */
function splitEntityValue(base: Obj, head: Obj, plan: EntityPlan): Obj {
  const out = clone(head) as Obj;
  const props: Obj = clone(isPlainObject(base.properties) ? base.properties : {}) as Obj;
  const hp = isPlainObject(head.properties) ? head.properties as Obj : {};
  for (const f of plan.added) props[f] = clone(hp[f]);
  for (const c of plan.keywords) {
    const fld = props[c.field] as Obj;
    if (c.direction === 'loosen' || c.direction === 'annotation') { if (c.after === undefined) delete fld[c.keyword]; else fld[c.keyword] = clone(c.after); }
    else if (c.direction === 'both') delete fld[c.keyword];
  }
  // baseline order for the baseline's fields (property order is visible in renderers), added fields after them
  const ordered: Obj = {};
  for (const k of Object.keys(props)) if (!plan.added.includes(k)) ordered[k] = props[k];
  for (const k of Object.keys(hp)) if (plan.added.includes(k)) ordered[k] = props[k];
  out.properties = ordered;
  return out;
}

const viewEntityFile = (viewFile: string): string | undefined => {
  const m = /^(model\/(?:v\d+\/)?([^/]+))\/views\//.exec(viewFile);
  return m ? `${m[1]}/${m[2]}.yaml` : undefined;
};
const v2ViewPath = (viewFile: string, n: number): string => viewFile.replace(/\/views\/(?:v\d+\/)?([^/]+)$/, `/views/v${n}/$1`);

/** Override member (`allOf[1]`) of a view value, created when missing. */
function overrideOf(view: Obj): Obj {
  const all = view.allOf as unknown[];
  if (!isPlainObject(all[1])) all[1] = {};
  const o = all[1] as Obj;
  if (!isPlainObject(o.properties)) o.properties = {};
  return o;
}

export interface Pin { file: string; field: string; keyword: string; value: unknown }

/** Add `keyword: value` to `field` in a view's override member unless the view already states it or excludes the field. */
function pinView(view: Obj, field: string, keyword: string, value: unknown, mode: 'keep' | 'tighter'): boolean {
  if (!Array.isArray(view.allOf)) return false;
  const o = overrideOf(view);
  const props = o.properties as Obj;
  const cur = props[field];
  if (cur === false) return false;
  if (!isPlainObject(cur)) { props[field] = { [keyword]: clone(value) }; return true; }
  if (cur[keyword] === undefined) { cur[keyword] = clone(value); return true; }
  if (mode === 'tighter' && typeof cur[keyword] === 'number' && typeof value === 'number') {
    const tighter = UPPER.has(keyword) ? Math.min(cur[keyword] as number, value) : LOWER.has(keyword) ? Math.max(cur[keyword] as number, value) : cur[keyword];
    if (tighter !== cur[keyword]) { cur[keyword] = tighter; return true; }
  }
  return false;
}

function excludeInView(view: Obj, field: string): boolean {
  if (!Array.isArray(view.allOf)) return false;
  const props = overrideOf(view).properties as Obj;
  if (props[field] === false) return false;
  props[field] = false;
  const o = (view.allOf as unknown[])[1] as Obj;
  if (Array.isArray(o.required)) { o.required = o.required.filter((x) => x !== field); if (!(o.required as unknown[]).length) delete o.required; }
  return true;
}

function cleanEmptyOverride(view: Obj): void {
  const all = view.allOf as unknown[];
  const o = all[1];
  if (isPlainObject(o) && isPlainObject(o.properties) && !Object.keys(o.properties).length) delete o.properties;
  if (isPlainObject(o) && !Object.keys(o).length && all.length === 2) all.pop();
}

// ---------------------------------------------------------------------------------------------------------------
// entity forks (row 6)

export interface ForkResult { state: TreeState; entity: string; to: string; files: Map<string, string> }

/**
 * Fork an entity into `model/v<n>/<Entity>/` (EMD §13.4 row 6): the entity, its views, fragments and examples are
 * copied from `source` (default: the state itself) with references re-relativized; references between the copied
 * files point to the copies. Returns the old → new file map. The state is changed in place.
 */
export function forkEntity(state: TreeState, entity: string, opts: { version: number; source?: TreeState }): ForkResult {
  const src = opts.source ?? state;
  // `entity` is an entity file (`model/[v<n>/]<E>/<E>.yaml`) or a name of an unversioned entity
  const file = entity.includes('/') ? entity : `model/${entity}/${entity}.yaml`;
  const base = posix.basename(posix.dirname(file));
  const dir = `${posix.dirname(file)}/`;
  const toDir = `model/v${opts.version}/${base}/`;
  const files = new Map<string, string>();
  for (const f of [...src.files.keys()].sort(codePointCompare)) if (f.startsWith(dir)) files.set(f, toDir + f.slice(dir.length));
  for (const [from, to] of files) {
    const v = moveRefs(src.files.get(from)!.value, from, to, (t) => files.get(t) ?? t);
    if (isPlainObject(v)) delete v['x-aspec-rev'];
    setFile(state, to, v);
  }
  return { state, entity: base, to: `${toDir}${base}.yaml`, files };
}

// ---------------------------------------------------------------------------------------------------------------
// versionEndpoint

export interface VersionOptions extends VersionPolicy {
  /** the target (or release) state the old endpoints must keep resolving to; omitted = plain copy (replay intent) */
  baseline?: TreeState;
  /** `--to v<n>` */
  to?: number;
  /** version every endpoint of the resource (same path without trailing template segments) */
  resource?: boolean;
  /** entities allowed to fork (`--fork-entity`); true = every entity that needs it */
  forkEntity?: boolean | string[];
}

export interface VersionedEndpoint { from: string; to: string; fromOperationId: string; toOperationId: string; fromFile: string; file: string; copied: string[] }

export interface VersionResult {
  ok: boolean;
  state: TreeState;
  endpoints: VersionedEndpoint[];
  /** created `views/v<n>/` files */
  views: string[];
  /** keyword pins added to `v<n>` views to keep them as on the baseline */
  pins: Pin[];
  /** fields excluded in the new views (removed fields) */
  exclusions: Pin[];
  /** files set back to their baseline value (the branch's edit moved to the copy) */
  restored: string[];
  /** entity forks created: entity → new entity file */
  forks: Record<string, string>;
  plans: EntityPlan[];
  /** endpoints that already had a successor: set back to the baseline without a new copy */
  frozen: string[];
  findings: VersionFinding[];
  proof?: EqualityProof;
}

/** Find endpoints by route key (`GET /api/v1/x/{id}`) or operationId. */
function findEndpoint(ops: Map<string, StateOperation>, k: string): StateOperation | undefined {
  return ops.get(k) ?? [...ops.values()].find((o) => o.operationId === k);
}

function resourceOf(path: string): string {
  const segs = path.split('/');
  while (segs.length > 1 && /^\{[^}]*\}$/.test(segs[segs.length - 1]!)) segs.pop();
  return segs.join('/');
}

/** Expand endpoints to whole resources (`--resource`). */
export function resourceEndpoints(s: TreeState, keys: string[]): string[] {
  const ops = operationsOf(s);
  const res = new Set<string>();
  for (const k of keys) { const o = findEndpoint(ops, k); if (o?.route.kind === 'path') res.add(resourceOf(o.route.path)); }
  return [...ops.values()].filter((o) => o.route.kind === 'path' && res.has(resourceOf(o.route.path))).map((o) => o.key).sort(codePointCompare);
}

/**
 * Version endpoints (EMD §13.4 steps 1–5). `head` is the branch state (with the breaking edits), `endpoints` route keys
 * or operationIds. Returns a new state; `head` is not changed.
 */
export async function versionEndpoint(head: TreeState, endpoints: string | string[], opts: VersionOptions = {}): Promise<VersionResult> {
  const r: VersionResult = { ok: true, state: cloneState(head), endpoints: [], views: [], pins: [], exclusions: [], restored: [], forks: {}, plans: [], frozen: [], findings: [] };
  const s = r.state;
  const base = opts.baseline;
  const ops = operationsOf(head);
  let keys = Array.isArray(endpoints) ? endpoints : [endpoints];
  if (opts.resource) keys = resourceEndpoints(head, keys);
  const targets: { op: StateOperation; newPath: string; newId: string; newFile: string; from?: number; to: number }[] = [];
  const frozen: StateOperation[] = [];
  for (const k of [...new Set(keys)]) {
    const op = findEndpoint(ops, k);
    if (!op || op.route.kind !== 'path') { r.findings.push({ code: 'unknown-endpoint', endpoint: k, detail: `endpoint ${k} not found` }); continue; }
    const succ = (head.files.get(op.file)!.value as Obj)['x-aspec-superseded-by'];
    if (base && typeof succ === 'string' && [...ops.values()].some((o) => o.operationId === succ)) { frozen.push(op); continue; }
    const np = versionedPath(op.route.path, { ...opts });
    if ('error' in np) { r.findings.push({ ...np.error, endpoint: op.key }); continue; }
    const newKey = `${op.route.method.toUpperCase()} ${np.path}`;
    if (ops.has(newKey) || [...ops.values()].some((o) => o.route.kind === 'path' && o.route.method.toUpperCase() === op.route.method.toUpperCase() && o.route.path.replace(/\{[^}]*\}/g, '{}') === np.path.replace(/\{[^}]*\}/g, '{}'))) {
      r.findings.push({ code: 'target-exists', endpoint: op.key, detail: `${newKey} already exists`, hint: 'apply the edits to the existing endpoint' });
      continue;
    }
    const newId = versionedOperationId(op.operationId, op.route.method, op.route.path, np.path, np.from, np.to);
    const newFile = s.manifest.layout.style === 'paths'
      ? `${routeFolder(s.manifest.layout, { kind: 'path', path: np.path })}/${newId}.yaml`
      : `operations/${newId}/operation.yaml`;
    targets.push({ op, newPath: np.path, newId, newFile, ...(np.from !== undefined ? { from: np.from } : {}), to: np.to });
  }
  if (r.findings.some((f) => f.code !== 'shared-change')) r.ok = false;
  if (!targets.length && !frozen.length) return r;
  const vn = Math.max(0, ...targets.map((t) => t.to));

  // ---- step 3 (with a baseline): split the entity changes the versioned endpoints reach. Endpoints that already have
  // a successor are frozen: they go back to the baseline without a new copy (their successor is versioned instead).
  const reached = new Set<string>();
  const reachedByCopies = new Set<string>();
  for (const t of targets) for (const f of refClosure(head, t.op.file)) { reached.add(f); reachedByCopies.add(f); }
  for (const o of frozen) for (const f of refClosure(head, o.file)) reached.add(f);
  const viewMap = new Map<string, string>(); // v1 view file → v<n> view file
  const forkMap = new Map<string, string>(); // file → fork file
  if (base) {
    const entityFiles = [...reached].filter((f) => head.files.get(f)?.kind === 'entity').sort(codePointCompare);
    const forkAllowed = (e: string) => opts.forkEntity === true || (Array.isArray(opts.forkEntity) && opts.forkEntity.includes(e));
    const plans = new Map<string, EntityPlan>();
    for (const ef of entityFiles) {
      const bv = base.files.get(ef)?.value, hv = head.files.get(ef)!.value;
      if (bv === undefined) continue; // new entity: nothing to keep
      const name = classifyModel(ef).entity ?? ef;
      const edir = `${posix.dirname(ef)}/`;
      const baseName = posix.basename(posix.dirname(ef));
      const plan = planEntity(name, ef, bv, hv);
      plans.set(ef, plan);
      r.plans.push(plan);
      if (plan.fork.length) {
        if (![...reachedByCopies].includes(ef)) {
          // reached only by frozen endpoints: the entity simply goes back to the baseline (no copy needs the change)
          for (const f of [...s.files.keys()]) if (f.startsWith(edir) && base.files.has(f) && !deepEqual(base.files.get(f)!.value, s.files.get(f)!.value)) { setFile(s, f, clone(base.files.get(f)!.value)); r.restored.push(f); }
          plan.fork = [];
          plans.delete(ef);
          continue;
        }
        if (!forkAllowed(name) && !forkAllowed(baseName)) {
          r.ok = false;
          r.findings.push({ code: 'fork-required', file: ef, detail: `${name}: ${plan.fork.join('; ')}`, hint: `aspec version ${targets.map((t) => t.op.operationId).join(' ')} --fork-entity ${name}` });
          continue;
        }
        const fk = forkEntity(s, ef, { version: vn, source: head });
        for (const [a, b] of fk.files) forkMap.set(a, b);
        r.forks[name] = fk.to;
        // the v1 entity and its views go back to the baseline
        for (const f of [...s.files.keys()]) {
          if (!f.startsWith(edir)) continue;
          const bvf = base.files.get(f)?.value;
          if (bvf === undefined) { s.files.delete(f); r.restored.push(f); }
          else if (!deepEqual(bvf, s.files.get(f)!.value)) { setFile(s, f, clone(bvf)); r.restored.push(f); }
        }
        for (const f of base.files.keys()) if (f.startsWith(edir) && !s.files.has(f)) { setFile(s, f, clone(base.files.get(f)!.value)); r.restored.push(f); }
      }
    }
    // shared files the versioned endpoints reach that the branch changed: not view-expressible (EMD gap)
    for (const f of [...reached].sort(codePointCompare)) {
      const k = head.files.get(f)?.kind;
      if (k && k.startsWith('shared-') && base.files.has(f) && !deepEqual(base.files.get(f)!.value, head.files.get(f)!.value)) {
        r.findings.push({ code: 'shared-change', file: f, detail: `${f} changed on the branch and is reached by a versioned endpoint; shared files are not split into views` });
      }
    }
    // entity values after the split
    for (const [ef, plan] of plans) {
      if (r.forks[plan.entity]) continue;
      const bv = base.files.get(ef)!.value as Obj, hv = head.files.get(ef)!.value as Obj;
      const nv = splitEntityValue(bv, hv, plan);
      if (!deepEqual(nv, hv)) setFile(s, ef, nv);
    }
    // views reached by the versioned endpoints that need a v<n> copy (fixpoint over embedded views)
    const reachedViews = [...reached].filter((f) => head.files.get(f)?.kind === 'entity-view' && !forkMap.has(f)).sort(codePointCompare);
    const copyViews = reachedViews.filter((f) => reachedByCopies.has(f));
    const changedEntity = (ef: string | undefined) => {
      if (!ef) return false;
      const p = plans.get(ef);
      return !!p && !r.forks[p.entity] && (p.removed.length + p.keywords.filter((k) => k.direction !== 'annotation').length > 0);
    };
    const needs = new Set<string>();
    let grew = true;
    while (grew) {
      grew = false;
      for (const vf of copyViews) {
        if (needs.has(vf)) continue;
        const bv = base.files.get(vf)?.value, hv = head.files.get(vf)!.value;
        const embedsChanged = refsOf(hv).some((x) => { const t = resolveRef(vf, x); return !!t && (needs.has(t) || forkMap.has(t)); });
        if (changedEntity(viewEntityFile(vf)) || (bv !== undefined && !deepEqual(bv, hv)) || embedsChanged) { needs.add(vf); grew = true; }
      }
    }
    for (const vf of [...needs].sort(codePointCompare)) viewMap.set(vf, v2ViewPath(vf, vn));
    // write v<n> views: the head view, references to v<n> views and forks, plus head's tightenings and exclusions
    for (const [vf, nf] of viewMap) {
      const nv = moveRefs(head.files.get(vf)!.value, vf, nf, (t) => viewMap.get(t) ?? forkMap.get(t) ?? t) as Obj;
      const plan = plans.get(viewEntityFile(vf) ?? '');
      if (plan && !r.forks[plan.entity] && Array.isArray(nv.allOf)) {
        for (const f of plan.removed) if (excludeInView(nv, f)) r.exclusions.push({ file: nf, field: f, keyword: 'false', value: false });
        for (const c of plan.keywords) {
          if (c.direction !== 'tighten' && c.direction !== 'both') continue;
          if (c.after === undefined) continue;
          if (pinView(nv, c.field, c.keyword, c.after, 'tighter')) r.pins.push({ file: nf, field: c.field, keyword: c.keyword, value: c.after });
        }
        cleanEmptyOverride(nv);
      }
      setFile(s, nf, nv);
      r.views.push(nf);
    }
    // v1 views: baseline content for the views the versioned endpoints reach, then pins for loosened keywords
    for (const vf of reachedViews) {
      const bv = base.files.get(vf)?.value;
      if (bv !== undefined && !deepEqual(bv, head.files.get(vf)!.value)) { setFile(s, vf, clone(bv)); r.restored.push(vf); }
    }
    // removed fields come back in the entity: every v1 view keeps its baseline handling of them (exclusion, required),
    // and the entity's example records keep their values (v2 views exclude the field, so its projection drops them)
    for (const [ef, plan] of plans) {
      if (r.forks[plan.entity] || !plan.removed.length) continue;
      const dir = ef.slice(0, ef.lastIndexOf('/'));
      const exf = `${dir}/examples.yaml`;
      const bex = base.files.get(exf)?.value, sex = s.files.get(exf)?.value;
      if (isPlainObject(bex) && isPlainObject(sex)) {
        const nv = clone(sex) as Obj;
        let changed = false;
        for (const [rec, bv] of Object.entries(bex)) {
          if (!isPlainObject(bv) || !isPlainObject(nv[rec])) continue;
          for (const f of plan.removed) if (f in bv && !deepEqual((nv[rec] as Obj)[f], bv[f])) { (nv[rec] as Obj)[f] = clone(bv[f]); changed = true; }
        }
        if (changed) { setFile(s, exf, nv); r.restored.push(exf); }
      }
      for (const vf of [...s.files.keys()].sort(codePointCompare)) {
        if (!vf.startsWith(`${dir}/views/`) || r.views.includes(vf) || !base.files.has(vf)) continue;
        const bo = (base.files.get(vf)!.value as Obj).allOf as unknown[] | undefined;
        const bov = Array.isArray(bo) && isPlainObject(bo[1]) ? bo[1] : undefined;
        if (!bov) continue;
        const v = clone(s.files.get(vf)!.value) as Obj;
        if (!Array.isArray(v.allOf)) continue;
        let changed = false;
        for (const f of plan.removed) {
          const bp = isPlainObject(bov.properties) ? (bov.properties as Obj)[f] : undefined;
          if (bp !== undefined) { const o = overrideOf(v); if (!deepEqual((o.properties as Obj)[f], bp)) { (o.properties as Obj)[f] = clone(bp); changed = true; } }
          if (Array.isArray(bov.required) && bov.required.includes(f)) {
            const o = overrideOf(v);
            const req = Array.isArray(o.required) ? o.required as string[] : [];
            if (!req.includes(f)) { o.required = [...req, f]; changed = true; }
          }
        }
        if (changed) { cleanEmptyOverride(v); setFile(s, vf, v); r.restored.push(vf); }
      }
    }
    for (const [ef, plan] of plans) {
      if (r.forks[plan.entity]) continue;
      const loosen = plan.keywords.filter((k) => (k.direction === 'loosen' || k.direction === 'both') && k.before !== undefined);
      if (!loosen.length) continue;
      const dir = ef.slice(0, ef.lastIndexOf('/'));
      for (const vf of [...s.files.keys()].sort(codePointCompare)) {
        if (!vf.startsWith(`${dir}/views/`) || s.files.get(vf)!.kind !== 'entity-view' || r.views.includes(vf)) continue;
        const v = clone(s.files.get(vf)!.value) as Obj;
        let changed = false;
        for (const c of loosen) if (pinView(v, c.field, c.keyword, c.before, 'keep')) { changed = true; r.pins.push({ file: vf, field: c.field, keyword: c.keyword, value: c.before }); }
        if (changed) setFile(s, vf, v);
      }
    }
  }

  // ---- steps 2 and 4: copy the operations and their folder files, link both
  for (const t of targets) {
    const srcState = head;
    const local = [...refClosure(srcState, t.op.file)].filter((f) => isLocalOf(srcState, t.op.file, f)).sort(codePointCompare);
    const oldDir = opFolder(srcState, t.op.file), newDir = posix.dirname(t.newFile);
    const fileMap = new Map<string, string>();
    for (const f of local) {
      let rest = f.slice(oldDir.length + 1);
      if (srcState.manifest.layout.style === 'paths' && rest === `_examples/${t.op.operationId}.yaml`) rest = `_examples/${t.newId}.yaml`;
      // schema names are unique in a tree (TR-013): a copied local schema gets the version in its name
      else if (srcState.files.get(f)?.kind === 'local-schema') rest = rest.replace(/([^/]+)\.yaml$/, (_m, n: string) => `${versionedName(n, t.from, t.to)}.yaml`);
      fileMap.set(f, `${newDir}/${rest}`);
    }
    const target = (x: string) => fileMap.get(x) ?? viewMap.get(x) ?? forkMap.get(x) ?? x;
    for (const [from, to] of fileMap) {
      if (s.files.has(to) && !t.newFile.startsWith(posix.dirname(to))) continue;
      setFile(s, to, moveRefs(srcState.files.get(from)!.value, from, to, target));
    }
    const copy = moveRefs(srcState.files.get(t.op.file)!.value, t.op.file, t.newFile, target) as Obj;
    copy['x-aspec-route'] = `${t.op.route.method} ${t.newPath}`;
    if (typeof copy.operationId === 'string') copy.operationId = t.newId;
    delete copy.deprecated;
    delete copy['x-aspec-superseded-by'];
    delete copy['x-aspec-rev'];
    copy['x-aspec-supersedes'] = t.op.operationId;
    setFile(s, t.newFile, copy, 'operation');
    // the old endpoint: back to the baseline (its edits now live in the copy), deprecated, linked
    const old = keepLinks(base?.files.get(t.op.file)?.value ?? srcState.files.get(t.op.file)!.value, srcState.files.get(t.op.file)!.value);
    if (base?.files.has(t.op.file) && !deepEqual(base.files.get(t.op.file)!.value, srcState.files.get(t.op.file)!.value)) r.restored.push(t.op.file);
    old.deprecated = true;
    old['x-aspec-superseded-by'] = t.newId;
    setFile(s, t.op.file, old, 'operation');
    if (base) {
      for (const f of local) {
        const bv = base.files.get(f)?.value;
        if (bv !== undefined && !deepEqual(bv, srcState.files.get(f)!.value)) { setFile(s, f, clone(bv)); r.restored.push(f); }
      }
    }
    r.endpoints.push({ from: t.op.key, to: `${t.op.route.method.toUpperCase()} ${t.newPath}`, fromOperationId: t.op.operationId, toOperationId: t.newId, fromFile: t.op.file, file: t.newFile, copied: [...fileMap.values()] });
  }
  for (const o of frozen) {
    const bv = base?.files.get(o.file)?.value;
    if (bv !== undefined && !deepEqual(bv, head.files.get(o.file)!.value)) { setFile(s, o.file, keepLinks(bv, head.files.get(o.file)!.value), 'operation'); r.restored.push(o.file); }
    for (const f of [...refClosure(head, o.file)].filter((x) => isLocalOf(head, o.file, x))) {
      const lv = base?.files.get(f)?.value;
      if (lv !== undefined && !deepEqual(lv, head.files.get(f)!.value)) { setFile(s, f, clone(lv)); r.restored.push(f); }
    }
  }
  r.frozen = frozen.map((o) => o.key);
  // files the restored baseline content references but the branch deleted (a shared enum of a removed field) come back
  if (base) {
    for (let grew = true; grew;) {
      grew = false;
      for (const [file, f] of [...s.files]) {
        for (const ref of refsOf(f.value)) {
          const t = resolveRef(file, ref);
          if (t && !s.files.has(t) && base.files.has(t)) { setFile(s, t, clone(base.files.get(t)!.value)); r.restored.push(t); grew = true; }
        }
      }
    }
  }
  refreshRootIndex(s);
  r.restored = [...new Set(r.restored)].sort(codePointCompare);
  r.views.sort(codePointCompare);

  // ---- step 5: equality proof
  if (base) {
    const added = new Set(r.plans.flatMap((p) => p.added));
    r.proof = await proveUnchanged(base, s, { addedFields: added });
    if (!r.proof.ok) { r.ok = false; r.findings.push({ code: 'proof-failed', detail: `${r.proof.failed.length} baseline endpoint(s) resolve differently: ${r.proof.failed.join(', ')}` }); }
  }
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// step 5: equality proof (CC-007)

export interface ResolvedDifference { pointer: string; before?: unknown; after?: unknown; allowed: boolean; why?: string }
export interface EqualityProof {
  ok: boolean;
  /** baseline endpoints compared */
  endpoints: number;
  /** endpoints that resolve differently in a way that is not allowed */
  failed: string[];
  /** endpoints missing in the result */
  missing: string[];
  differences: Record<string, ResolvedDifference[]>;
}

const OP_ANNOTATIONS = new Set(['summary', 'description', 'externalDocs']);
const OP_IGNORED = new Set(['deprecated', 'x-aspec-superseded-by', 'x-aspec-supersedes', 'x-aspec-rev']);

/** A resolved operation without derived values (supersede links, deprecation, `x-aspec-rev` anywhere). */
export function comparableOperation(v: unknown): unknown {
  const strip = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(strip);
    if (!isPlainObject(x)) return x;
    const o: Obj = {};
    for (const [k, c] of Object.entries(x)) if (k !== 'x-aspec-rev') o[k] = strip(c);
    return o;
  };
  const o = strip(v);
  if (isPlainObject(o)) for (const k of OP_IGNORED) delete o[k];
  return o;
}

/** Pointer-level differences of two resolved values (arrays compared as a whole). */
export function resolvedDiff(a: unknown, b: unknown, pointer = ''): { pointer: string; before?: unknown; after?: unknown }[] {
  if (canonicalJson(a) === canonicalJson(b)) return [];
  if (isPlainObject(a) && isPlainObject(b)) {
    const out: { pointer: string; before?: unknown; after?: unknown }[] = [];
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort(codePointCompare)) {
      const p = `${pointer}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}`;
      if (!(k in a)) out.push({ pointer: p, after: b[k] });
      else if (!(k in b)) out.push({ pointer: p, before: a[k] });
      else out.push(...resolvedDiff(a[k], b[k], p));
    }
    return out;
  }
  return [{ pointer, before: a, after: b }];
}

/**
 * Prove that every endpoint of `baseline` resolves in `result` exactly as before (EMD §13.4 step 5, CC-007), apart
 * from derived values. Allowed differences: a property added whose name is an entity field the branch added (an
 * optional entity field reaches every view that does not exclude it, EMD §3.3) and annotation keywords.
 */
export async function proveUnchanged(baseline: TreeState, result: TreeState, opts: { addedFields?: Set<string>; endpoints?: string[]; exact?: boolean } = {}): Promise<EqualityProof> {
  const [eb, er] = await Promise.all([resolvedOf(baseline), resolvedOf(result)]);
  const proof: EqualityProof = { ok: true, endpoints: 0, failed: [], missing: [], differences: {} };
  const added = opts.addedFields ?? new Set<string>();
  for (const [k, e] of [...eb].sort((x, y) => codePointCompare(x[0], y[0]))) {
    if (opts.endpoints && !opts.endpoints.includes(k)) continue;
    proof.endpoints++;
    const x = er.get(k);
    if (!x) { proof.missing.push(k); proof.failed.push(k); continue; }
    const d = resolvedDiff(comparableOperation(e.value), comparableOperation(x.value));
    if (!d.length) continue;
    const diffs: ResolvedDifference[] = d.map((q) => {
      const segs = q.pointer.split('/');
      const last = segs[segs.length - 1]!;
      if (opts.exact) return { ...q, allowed: false };
      if (q.before === undefined && segs[segs.length - 2] === 'properties' && added.has(last)) return { ...q, allowed: true, why: 'added entity field' };
      if (ANNOTATIONS.has(last) || (segs.length === 2 && OP_ANNOTATIONS.has(last))) return { ...q, allowed: true, why: 'annotation' };
      if (segs.includes('examples') || segs.includes('example')) return { ...q, allowed: true, why: 'example' };
      return { ...q, allowed: false };
    });
    proof.differences[k] = diffs;
    if (diffs.some((q) => !q.allowed)) proof.failed.push(k);
  }
  proof.ok = proof.failed.length === 0;
  return proof;
}

// bundles of states are memoized by state digest: a version run bundles the same baseline several times
const bundleMemo = new Map<string, Promise<Obj>>();
/** Render bundle (`allOf` merged) of a state, memoized by content. */
export function renderBundleOf(s: TreeState): Promise<Obj> {
  const key = sha256(stateDigest(s) + manifestTextOf(s));
  let p = bundleMemo.get(key);
  if (!p) {
    p = (async () => {
      const r = await bundleTree(await treeOf(s), { allof: 'merge', skipCheck: true });
      if (!r.doc) throw new Error(`bundle blocked: ${r.findings.map((f) => f.rule).join(', ')}`);
      return r.doc as Obj;
    })();
    bundleMemo.set(key, p);
    p.catch(() => bundleMemo.delete(key));
    if (bundleMemo.size > 32) bundleMemo.delete(bundleMemo.keys().next().value!);
  }
  return p;
}

/** Resolved endpoints of a state (EMD §13.2 step 3), from the memoized render bundle. */
export async function resolvedOf(s: TreeState): Promise<Map<string, ResolvedEndpoint>> {
  return endpointsOfDoc(clone(await renderBundleOf(s)) as Obj);
}

// ---------------------------------------------------------------------------------------------------------------
// CC-006 detection and `version --auto`

export interface BreakingEndpoint {
  key: string;
  operationId?: string;
  /** breaking (or unclassified) changes of the endpoint */
  changes: Change[];
  removed: boolean;
  /** removal of a deprecated endpoint whose successor exists (allowed, EMD §13.4) */
  removalAllowed?: boolean;
  /** the exact remediation command */
  command: string;
}

const norm = (k: string) => k.replace(/\{[^}]*\}/g, '{}');

/**
 * Endpoints of `baseline` that `head` changes in a breaking way (classifier of HLD §7.1 on the render bundles) or
 * removes; removals of deprecated endpoints with a live successor are reported with `removalAllowed`.
 */
export async function breakingEndpoints(baseline: TreeState, head: TreeState): Promise<BreakingEndpoint[]> {
  const [db, dh] = await Promise.all([renderBundleOf(baseline), renderBundleOf(head)]);
  const changes = classifyChanges(buildModel(clone(db) as Obj), buildModel(clone(dh) as Obj));
  const bops = operationsOf(baseline), hops = operationsOf(head);
  const byNorm = new Map<string, StateOperation>();
  for (const o of [...bops.values(), ...hops.values()]) if (!byNorm.has(norm(o.key))) byNorm.set(norm(o.key), o);
  const out = new Map<string, BreakingEndpoint>();
  for (const c of changes) {
    if (!c.operation || (c.class !== 'breaking' && c.class !== 'unclassified')) continue;
    const o = byNorm.get(c.operation);
    if (!o || ![...bops.values()].some((b) => norm(b.key) === c.operation)) continue; // only endpoints of the baseline
    const removed = c.rule === 'operation' && c.action === 'remove';
    let e = out.get(o.key);
    if (!e) {
      e = { key: o.key, operationId: o.operationId, changes: [], removed, command: `aspec version ${o.operationId}` };
      out.set(o.key, e);
    }
    e.changes.push(c);
    if (removed) {
      const bv = baseline.files.get(o.file)?.value as Obj | undefined;
      const succ = bv?.['x-aspec-superseded-by'];
      e.removalAllowed = bv?.deprecated === true && typeof succ === 'string' && [...hops.values()].some((h) => h.operationId === succ);
      e.command = e.removalAllowed ? 'git commit --trailer "Aspec-Ticket: <ticket>"' : `aspec version ${o.operationId}  # deprecate with a successor before removing`;
    }
  }
  return [...out.values()].sort((a, b) => codePointCompare(a.key, b.key));
}

/**
 * `aspec version --auto`: version every endpoint that `breakingEndpoints` reports against `baseline` (removals
 * excluded); `target` (default `baseline`) is what the old endpoints are kept as and proved against. With
 * `equality: true` also every baseline endpoint that fails the equality proof (CC-007), which catches changes the
 * classifier calls non-breaking (E-56 TC-10).
 */
export async function versionAuto(baseline: TreeState, head: TreeState, opts: Omit<VersionOptions, 'baseline'> & { equality?: boolean; target?: TreeState } = {}): Promise<VersionResult & { breaking: BreakingEndpoint[]; equalityFailed: string[] }> {
  const breaking = await breakingEndpoints(baseline, head);
  const keys = new Set(breaking.filter((b) => !b.removed).map((b) => b.key));
  let equalityFailed: string[] = [];
  if (opts.equality) {
    const added = new Set<string>();
    for (const [f, x] of head.files) if (x.kind === 'entity' && baseline.files.has(f)) for (const a of planEntity('', f, baseline.files.get(f)!.value, x.value).added) added.add(a);
    const p = await proveUnchanged(baseline, head, { addedFields: added });
    const hops = operationsOf(head);
    equalityFailed = p.failed.filter((k) => hops.has(k));
    for (const k of equalityFailed) keys.add(k);
  }
  if (!keys.size) return { ok: true, state: cloneState(head), endpoints: [], views: [], pins: [], exclusions: [], restored: [], forks: {}, plans: [], frozen: [], findings: [], breaking, equalityFailed };
  // with a release baseline, the old endpoints are kept as on the target (unreleased non-breaking edits stay)
  const r = await versionEndpoint(head, [...keys].sort(codePointCompare), { ...opts, baseline: opts.target ?? baseline });
  return { ...r, breaking, equalityFailed };
}
