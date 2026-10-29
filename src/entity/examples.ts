/**
 * Examples in the model (EMD §13.8, POC E-61): `model/<Entity>/examples.yaml` holds named full records; `bundle`
 * projects them through each operation's normalized views into media-type examples, and the CC-010 checks keep them
 * valid. The same records seed the stateful mock (E-49, `src/mock`).
 *
 * Projection: a record is a full entity record; projecting it through a normalized component keeps only the properties
 * the component declares (excluded and position-filtered fields drop out), and fills embedded views (`schedule` in
 * `CoreSymbolRead`) from the related entity's record found by the relation ID (`scheduleId`, `x-aspec-relation`).
 *
 * Selection: a media type may name the records it shows with `x-aspec-records: [name, …]` (removed from the output);
 * an `example`/`examples` already on the media type (from `_examples/`) is a local override and wins.
 */
import { canonicalJson, codePointCompare, escapePointer, isPlainObject, pointerOf } from '../util/canon.ts';
import { openApiAjv, type ValidateFunction } from '../util/ajv.ts';
import { HTTP_METHODS } from '../oas/tables.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import { entityIndex, type EntityIndex } from './model.ts';
import type { OriginIndex } from '../assemble/assemble.ts';
import type { Tree } from '../layout/tree.ts';
import type { RepoPath } from '../store/store.ts';
import type { NormalizedComponent } from './normalize.ts';

type Obj = Record<string, unknown>;
const CS = '#/components/schemas/';
const refName = (r: unknown): string | undefined => (typeof r === 'string' && r.startsWith(CS) ? r.slice(CS.length).replace(/~1/g, '/').replace(/~0/g, '~') : undefined);

export interface ModelRecords {
  index: EntityIndex;
  /** entity → record name → record (file order kept) */
  byEntity: Map<string, Map<string, Obj>>;
  files: Map<string, RepoPath>;
}

/** Read every `examples.yaml` of the model. */
export function loadModelRecords(tree: Tree, index: EntityIndex = entityIndex(tree)): ModelRecords {
  const byEntity = new Map<string, Map<string, Obj>>();
  const files = new Map<string, RepoPath>();
  for (const [name, e] of [...index.entities].sort((a, b) => codePointCompare(a[0], b[0]))) {
    if (!e.examplesFile) continue;
    const v = tree.file(e.examplesFile)?.value;
    const recs = new Map<string, Obj>();
    if (isPlainObject(v)) for (const [k, r] of Object.entries(v)) if (isPlainObject(r)) recs.set(k, r);
    byEntity.set(name, recs);
    files.set(name, e.examplesFile);
  }
  return { index, byEntity, files };
}

/** The identity field of an entity: `id` when present, else its first `readOnly` field. */
export function idField(index: EntityIndex, entity: string): string | undefined {
  const e = index.entities.get(entity);
  if (!e) return undefined;
  if ('id' in e.fields) return 'id';
  return e.readOnly[0];
}

/** Relation field of `entity` that points to `related` (prefers `<prop>Id`, then any `x-aspec-relation` match). */
export function relationField(index: EntityIndex, entity: string, related: string, prop?: string): string | undefined {
  const e = index.entities.get(entity);
  if (!e) return undefined;
  const cands = Object.entries(e.relations).filter(([, r]) => r === related || related.startsWith(r)).map(([f]) => f).sort(codePointCompare);
  if (prop && cands.includes(`${prop}Id`)) return `${prop}Id`;
  if (prop && cands.includes(`${prop}Ids`)) return `${prop}Ids`;
  return cands[0];
}

export interface ProjectContext {
  doc: Obj;
  components: Map<string, NormalizedComponent>;
  records: ModelRecords;
  /** record lookup (defaults to the model records; the mock passes its live store) */
  lookup?: (entity: string, id: unknown) => Obj | undefined;
}

function componentSchema(doc: Obj, name: string): unknown {
  const c = isPlainObject(doc.components) ? (doc.components as Obj).schemas : undefined;
  return isPlainObject(c) ? c[name] : undefined;
}

/** The entity a (normalized) schema is about: a component of the entity model, directly or as array items. */
export function entityOfSchema(ctx: Pick<ProjectContext, 'doc' | 'components'>, schema: unknown): { entity: string; component: string; array: boolean } | undefined {
  if (!isPlainObject(schema)) return undefined;
  const n = refName(schema.$ref);
  if (n) { const c = ctx.components.get(n); return c ? { entity: c.annotation.entity, component: n, array: false } : undefined; }
  if (schema.type === 'array' && isPlainObject(schema.items)) { const i = entityOfSchema(ctx, schema.items); return i && !i.array ? { ...i, array: true } : undefined; }
  return undefined;
}

/** Project a full entity record through a schema of the bundle. */
export function projectRecord(ctx: ProjectContext, schema: unknown, value: unknown, entity?: string, depth = 0): unknown {
  if (depth > 16 || !isPlainObject(schema)) return value;
  const n = refName(schema.$ref);
  if (n) {
    const c = ctx.components.get(n);
    return projectRecord(ctx, componentSchema(ctx.doc, n), value, c?.annotation.entity ?? entity, depth + 1);
  }
  if (Array.isArray(value)) return isPlainObject(schema.items) ? value.map((x) => projectRecord(ctx, schema.items, x, entity, depth + 1)) : value;
  if (!isPlainObject(value)) return value;
  const props = isPlainObject(schema.properties) ? schema.properties as Obj : undefined;
  if (!props) return value;
  const lookup = ctx.lookup ?? ((e: string, id: unknown) => {
    const f = idField(ctx.records.index, e);
    return f ? [...(ctx.records.byEntity.get(e)?.values() ?? [])].find((r) => canonicalJson(r[f]) === canonicalJson(id)) : undefined;
  });
  const out: Obj = {};
  for (const [k, ps] of Object.entries(props)) {
    if (ps === false) continue;
    if (k in value) { out[k] = projectRecord(ctx, ps, value[k], undefined, depth + 1); continue; }
    // embedded related entity: fill from the related record found by the relation ID
    const rel = entityOfSchema(ctx, ps);
    if (!rel || !entity) continue;
    const f = relationField(ctx.records.index, entity, rel.entity, k);
    if (!f) continue;
    const ids = value[f];
    if (rel.array && Array.isArray(ids)) {
      const items = ids.map((id) => lookup(rel.entity, id)).filter((r): r is Obj => !!r);
      out[k] = projectRecord(ctx, ps, items, rel.entity, depth + 1);
    } else if (!rel.array && ids !== undefined) {
      const r = lookup(rel.entity, ids);
      if (r) out[k] = projectRecord(ctx, ps, r, rel.entity, depth + 1);
    }
  }
  return out;
}

/**
 * Example value for a media-type schema from the model records: per record for an entity view; one `all` example for
 * an array of a view; one `all` example for an envelope (a non-entity object with one array property of a view, whose
 * integer properties get the record count).
 */
export function examplesForSchema(ctx: ProjectContext, schema: unknown, select?: string[]): { name: string; record?: string; entity: string; component: string; value: unknown }[] | undefined {
  const pick = (entity: string) => {
    const recs = [...(ctx.records.byEntity.get(entity) ?? new Map<string, Obj>())];
    return select ? recs.filter(([k]) => select.includes(k)) : recs;
  };
  const direct = entityOfSchema(ctx, schema);
  if (direct) {
    const recs = pick(direct.entity);
    if (!recs.length) return undefined;
    if (!direct.array) return recs.map(([k, r]) => ({ name: k, record: k, entity: direct.entity, component: direct.component, value: projectRecord(ctx, schema, r) }));
    return [{ name: 'all', entity: direct.entity, component: direct.component, value: recs.map(([, r]) => projectRecord(ctx, (schema as Obj).items, r)) }];
  }
  // envelope
  let s: unknown = schema;
  const n = isPlainObject(s) ? refName(s.$ref) : undefined;
  if (n) s = componentSchema(ctx.doc, n);
  if (!isPlainObject(s) || !isPlainObject(s.properties)) return undefined;
  const props = s.properties as Obj;
  const arrays = Object.entries(props).map(([k, p]) => [k, entityOfSchema(ctx, p)] as const).filter(([, e]) => e?.array);
  if (arrays.length !== 1) return undefined;
  const [arrKey, arr] = arrays[0]!;
  const recs = pick(arr!.entity);
  if (!recs.length) return undefined;
  const required = Array.isArray(s.required) ? s.required as string[] : [];
  const value: Obj = {};
  for (const [k, p] of Object.entries(props)) {
    if (k === arrKey) value[k] = recs.map(([, r]) => projectRecord(ctx, (p as Obj).items, r));
    else if (isPlainObject(p) && p.type === 'integer') value[k] = recs.length;
    else if (required.includes(k)) return undefined;
  }
  return [{ name: 'all', entity: arr!.entity, component: arr!.component, value }];
}

interface MediaSite { pointer: string; media: Obj; operationId?: string; position: 'request' | 'response' }

/** Every media type of every operation (requests and responses, webhooks and callbacks included). */
export function mediaSites(doc: Obj): MediaSite[] {
  const out: MediaSite[] = [];
  const visitOp = (op: Obj, segs: (string | number)[], inverted: boolean) => {
    const opId = typeof op.operationId === 'string' ? op.operationId : undefined;
    const content = (c: unknown, at: (string | number)[], position: 'request' | 'response') => {
      if (!isPlainObject(c)) return;
      for (const [m, mt] of Object.entries(c).sort((a, b) => codePointCompare(a[0], b[0]))) if (isPlainObject(mt)) out.push({ pointer: pointerOf([...at, m]), media: mt, ...(opId ? { operationId: opId } : {}), position });
    };
    if (isPlainObject(op.requestBody)) content((op.requestBody as Obj).content, [...segs, 'requestBody', 'content'], inverted ? 'response' : 'request');
    if (isPlainObject(op.responses)) for (const [code, r] of Object.entries(op.responses).sort((a, b) => codePointCompare(a[0], b[0]))) if (isPlainObject(r)) content(r.content, [...segs, 'responses', code, 'content'], inverted ? 'request' : 'response');
    if (isPlainObject(op.callbacks)) for (const [cb, exprs] of Object.entries(op.callbacks)) if (isPlainObject(exprs)) for (const [ex, item] of Object.entries(exprs)) if (isPlainObject(item)) for (const m of HTTP_METHODS) if (isPlainObject(item[m])) visitOp(item[m] as Obj, [...segs, 'callbacks', cb, ex, m], !inverted);
  };
  for (const top of ['paths', 'webhooks'] as const) {
    const items = doc[top];
    if (!isPlainObject(items)) continue;
    for (const p of Object.keys(items).sort(codePointCompare)) {
      const item = items[p];
      if (!isPlainObject(item)) continue;
      for (const m of HTTP_METHODS) if (isPlainObject(item[m])) visitOp(item[m] as Obj, [top, p, m], top === 'webhooks');
    }
  }
  return out;
}

/** Validator for a schema of a bundled document (component references resolve inside the document). */
export function documentValidator(doc: Obj): (schema: unknown, value: unknown) => { ok: boolean; errors: string[] } {
  const cache = new Map<string, ValidateFunction>();
  const ajv = openApiAjv();
  return (schema, value) => {
    const key = canonicalJson(schema);
    let v = cache.get(key);
    if (!v) {
      v = ajv.compile({ ...(isPlainObject(schema) ? schema : { allOf: [schema] }), components: doc.components } as object);
      cache.set(key, v);
    }
    const ok = v(value) as boolean;
    return { ok, errors: ok ? [] : (v.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? ''}`.trim()) };
  };
}

export interface ProjectionResult {
  findings: Finding[];
  /** media-type pointer → example names projected there */
  projected: Map<string, string[]>;
}

/**
 * Bundle step (after view normalization): fill media-type examples from the model records and check every projected
 * and local example against its position's schema (CC-010). Works in place on `doc`.
 */
export function projectExamples(tree: Tree, doc: Obj, origins: OriginIndex, components: Map<string, NormalizedComponent>, opts: { records?: ModelRecords; level?: 'E' | 'W' } = {}): ProjectionResult {
  const records = opts.records ?? loadModelRecords(tree);
  const level = opts.level ?? 'E';
  const findings: Finding[] = [];
  const projected = new Map<string, string[]>();
  const ctx: ProjectContext = { doc, components, records };
  const validate = documentValidator(doc);
  for (const site of mediaSites(doc)) {
    const select = Array.isArray(site.media['x-aspec-records']) ? (site.media['x-aspec-records'] as unknown[]).map(String) : undefined;
    delete site.media['x-aspec-records'];
    if (site.media.schema === undefined) continue;
    const local = site.media.example !== undefined || site.media.examples !== undefined;
    if (local) {
      // local override (`_examples/`): validated, never replaced
      const vals: [string, unknown][] = site.media.example !== undefined ? [['example', site.media.example]] : Object.entries(site.media.examples as Obj).filter(([, e]) => isPlainObject(e) && 'value' in e).map(([k, e]) => [k, (e as Obj).value]);
      for (const [name, v] of vals) {
        const r = validate(site.media.schema, v);
        if (!r.ok) {
          const o = origins.lookup(site.pointer + (name === 'example' ? '/example' : `/examples/${escapePointer(name)}`));
          findings.push(makeFinding({ rule: 'CC-010', level, ...(o ? { file: o.file, pointer: o.pointer } : {}), identityPath: site.pointer, template: 'example-invalid-local', text: 'A local example does not validate against the schema of its position.', actual: { operation: site.operationId, example: name, errors: r.errors } }));
        }
      }
      continue;
    }
    const exs = examplesForSchema(ctx, site.media.schema, select);
    if (!exs?.length) continue;
    const kept: Obj = {};
    for (const ex of exs) {
      const r = validate(site.media.schema, ex.value);
      if (!r.ok) {
        findings.push(makeFinding({
          rule: 'CC-010', level, file: records.files.get(ex.entity) ?? '', pointer: ex.record ? `/${escapePointer(ex.record)}` : '', identityPath: `${site.pointer}#${ex.name}`,
          template: 'example-invalid-projected', text: 'A model record projected through a view does not validate against the schema of its position.',
          actual: { operation: site.operationId, view: ex.component, record: ex.record ?? ex.name, errors: r.errors },
          action: 'Select another record with x-aspec-records on the media type, fix the record, or add a local example override.',
        }));
        continue;
      }
      kept[ex.name] = { value: ex.value };
    }
    if (!Object.keys(kept).length) continue;
    site.media.examples = kept;
    projected.set(site.pointer, Object.keys(kept));
    for (const ex of exs) if (kept[ex.name]) origins.set(`${site.pointer}/examples/${escapePointer(ex.name)}`, { file: records.files.get(ex.entity) ?? '', pointer: ex.record ? `/${escapePointer(ex.record)}` : '', role: 'generated' });
  }
  return { findings, projected };
}

/**
 * Record-level CC-010 checks that need no bundle: relation IDs that no record of the related entity has and (with
 * `base`) entity fields added since `base` that no record shows.
 */
export function checkModelRecords(tree: Tree, opts: { base?: Tree } = {}): Finding[] {
  const index = entityIndex(tree);
  const recs = loadModelRecords(tree, index);
  const findings: Finding[] = [];
  for (const [entity, rs] of recs.byEntity) {
    const e = index.entities.get(entity)!;
    const file = recs.files.get(entity)!;
    for (const [name, r] of rs) {
      for (const [field, related] of Object.entries(e.relations).sort((a, b) => codePointCompare(a[0], b[0]))) {
        if (r[field] === undefined) continue;
        const ids = Array.isArray(r[field]) ? r[field] as unknown[] : [r[field]];
        const idf = idField(index, related);
        const target = recs.byEntity.get(related);
        for (const id of ids) {
          if (target && idf && [...target.values()].some((x) => canonicalJson(x[idf]) === canonicalJson(id))) continue;
          findings.push(makeFinding({ rule: 'CC-010', level: 'E', file, pointer: `/${escapePointer(name)}/${escapePointer(field)}`, template: 'example-relation-missing', text: 'A relation ID in a model record has no record in the related entity.', actual: { entity, record: name, field, related, id } }));
        }
      }
    }
  }
  if (opts.base) {
    const before = entityIndex(opts.base);
    for (const [entity, e] of [...index.entities].sort((a, b) => codePointCompare(a[0], b[0]))) {
      const old = before.entities.get(entity);
      const added = Object.keys(e.fields).filter((f) => !old || !(f in old.fields)).sort(codePointCompare);
      const rs = [...(recs.byEntity.get(entity)?.values() ?? [])];
      for (const f of added) {
        if (rs.some((r) => r[f] !== undefined)) continue;
        findings.push(makeFinding({ rule: 'CC-010', level: 'E', file: e.examplesFile ?? e.file, pointer: '', identityPath: `${entity}/${f}`, template: 'example-field-uncovered', text: 'A field added to the entity appears in none of its example records.', actual: { entity, field: f } }));
      }
    }
  }
  return findings;
}
