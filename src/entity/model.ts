/**
 * Entity-model index (EMD §3): entities, views and their structure, read from a loaded tree.
 * Foundation for the entity-model experiments (E-32+); tracks extend it by adding functions, not by changing these.
 */
import { codePointCompare, isPlainObject } from '../util/canon.ts';
import { resolveTreeRef } from '../graph/graph.ts';
import { classifyModel, type Tree, type TreeFile } from '../layout/tree.ts';
import type { RepoPath } from '../store/store.ts';

/** What a view says about its entity (EMD §3.3), read from `allOf: [{$ref: entity}, {required, properties, …}]`. */
export interface ViewSpec {
  /** component name, e.g. `CoreSymbolCreate` */
  name: string;
  file: RepoPath;
  /** entity component name the view is over (undefined when the first `allOf` member does not reach an entity) */
  entity?: string;
  required: string[];
  /** properties set to `false` (excluded fields) */
  excluded: string[];
  /** properties of the override member that re-state an entity field with extra keywords (tightenings or loosenings) */
  tightened: Record<string, Record<string, unknown>>;
  /** properties the override member adds that the entity does not define (embedded views or new fields) */
  added: Record<string, unknown>;
  /** added properties that reference another view: property → view component name */
  embedded: Record<string, string>;
  /** `unevaluatedProperties: false` on the override member */
  closed: boolean;
  /** `allOf` members after the entity and the override member (unusual; reported by ME rules) */
  extra: unknown[];
  /** the view file did not have the expected `allOf: [entity, override?]` form */
  malformed: boolean;
}

export interface EntityInfo {
  name: string;
  file: RepoPath;
  /** directory of the entity, e.g. `api/model/CoreSymbol` */
  dir: RepoPath;
  /** properties of the entity file (field name → schema) */
  fields: Record<string, unknown>;
  /** `x-aspec-relation` per field */
  relations: Record<string, string>;
  readOnly: string[];
  writeOnly: string[];
  /** views keyed by component name */
  views: Map<string, ViewSpec>;
  examplesFile?: RepoPath;
  fragments: RepoPath[];
}

export interface EntityIndex {
  entities: Map<string, EntityInfo>;
  views: Map<string, ViewSpec>;
  entityByFile: Map<RepoPath, EntityInfo>;
  viewByFile: Map<RepoPath, ViewSpec>;
}

function props(v: unknown): Record<string, unknown> {
  return isPlainObject(v) && isPlainObject(v.properties) ? (v.properties as Record<string, unknown>) : {};
}

/** Build the entity index of a tree. */
export function entityIndex(tree: Tree): EntityIndex {
  const entities = new Map<string, EntityInfo>();
  const entityByFile = new Map<RepoPath, EntityInfo>();
  const files = [...tree.files.values()].sort((a, b) => codePointCompare(a.path, b.path));
  for (const f of files) {
    if (f.kind !== 'entity' || !f.name) continue;
    const fields = props(f.value);
    const relations: Record<string, string> = {};
    const readOnly: string[] = [];
    const writeOnly: string[] = [];
    for (const [k, s] of Object.entries(fields)) {
      if (!isPlainObject(s)) continue;
      if (typeof s['x-aspec-relation'] === 'string') relations[k] = s['x-aspec-relation'];
      if (s.readOnly === true) readOnly.push(k);
      if (s.writeOnly === true) writeOnly.push(k);
    }
    const info: EntityInfo = { name: f.name, file: f.path, dir: f.path.slice(0, f.path.lastIndexOf('/')), fields, relations, readOnly, writeOnly, views: new Map(), fragments: [] };
    entities.set(f.name, info);
    entityByFile.set(f.path, info);
  }
  const entityNamed = (f: TreeFile) => { const e = classifyModel(f.rel).entity; return e ? entities.get(e) : undefined; };
  for (const f of files) {
    const e = entityNamed(f);
    if (!e) continue;
    if (f.kind === 'entity-examples') e.examplesFile = f.path;
    if (f.kind === 'entity-fragment') e.fragments.push(f.path);
  }
  const views = new Map<string, ViewSpec>();
  const viewByFile = new Map<RepoPath, ViewSpec>();
  for (const f of files) {
    if (f.kind !== 'entity-view' || !f.name) continue;
    const spec = readView(tree, f, entityByFile);
    views.set(spec.name, spec);
    viewByFile.set(f.path, spec);
    if (spec.entity) entities.get(spec.entity)?.views.set(spec.name, spec);
    else entityNamed(f)?.views.set(spec.name, spec);
  }
  return { entities, views, entityByFile, viewByFile };
}

/** Parse a view file into its spec. */
export function readView(tree: Tree, f: TreeFile, entityByFile: Map<RepoPath, EntityInfo>): ViewSpec {
  const spec: ViewSpec = { name: f.name!, file: f.path, required: [], excluded: [], tightened: {}, added: {}, embedded: {}, closed: false, extra: [], malformed: false };
  const v = f.value;
  const all = isPlainObject(v) && Array.isArray(v.allOf) ? v.allOf : undefined;
  if (!all || !isPlainObject(all[0]) || typeof all[0].$ref !== 'string') { spec.malformed = true; return spec; }
  const target = resolveTreeRef(tree, f.path, all[0].$ref as string).to;
  const ent = target ? entityByFile.get(target) : undefined;
  if (!ent) { spec.malformed = true; return spec; }
  spec.entity = ent.name;
  const over = all[1];
  if (over !== undefined) {
    if (!isPlainObject(over)) spec.malformed = true;
    else {
      if (Array.isArray(over.required)) spec.required = over.required.filter((x): x is string => typeof x === 'string');
      if (over.unevaluatedProperties === false) spec.closed = true;
      for (const [k, s] of Object.entries(props(over))) {
        if (s === false) { spec.excluded.push(k); continue; }
        if (k in ent.fields) { if (isPlainObject(s)) spec.tightened[k] = s; continue; }
        spec.added[k] = s;
        const ref = isPlainObject(s) && typeof s.$ref === 'string' ? s.$ref : isPlainObject(s) && isPlainObject(s.items) && typeof s.items.$ref === 'string' ? s.items.$ref : undefined;
        if (ref) {
          const to = resolveTreeRef(tree, f.path, ref).to;
          const vf = to ? tree.file(to) : undefined;
          if (vf?.kind === 'entity-view' && vf.name) spec.embedded[k] = vf.name;
        }
      }
    }
  }
  spec.extra = all.slice(2);
  return spec;
}
