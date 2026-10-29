/**
 * H5 entity tree generator (Entity-Model POC Tasks §2.1): a valid entity-model tree (EMD §3) in the `paths` layout,
 * seeded and deterministic. Used for scale (E-50) and property tests (E-35, E-41, E-57, E-62).
 *
 * Shape: N entity slots, each an entity with M views (`read`, `summary`, `create`, `update`, `detail`, `export`,
 * `admin`, `public`, in that order) and K operation families. A family is a resource collection at one path
 * (`/api/v1/<plural>` for the first, `/api/v1/<scope>/{<scope>_id}/<plural>` for the others) with one operation per
 * view use (list → summary through a `_schemas/` envelope, create → create/read, get → read, update → update/read,
 * delete, and `GET …/{id}/<view>` for each further view), so every view is used by about K operations.
 * Relations are ID fields with `x-aspec-relation` to earlier entities; `read` views embed the related `summary` view
 * and `detail` views the related `read` view (nesting up to 3 levels). Some slots are polymorphic groups (2-3 subtype
 * entities with a `kind` discriminator, `oneOf` payloads in `_schemas/`). Some operation bodies carry an inline
 * override (`allOf: [view, {tightening or exclusion}]`, EMD §3.3). Every entity has an `examples.yaml` that
 * validates against it. Slot 0 is the configurable hot entity: the generator places its operations so that exactly
 * `hot.operations` operations reach it (directly through its views, or through views of `hot.embeddedBy` entities that
 * embed its summary view), when the budget allows.
 *
 * With `operations` set, operations are allocated round-robin over the non-hot slots (K families each first, then
 * more) and the last family is truncated, so the tree has exactly that many operations.
 */
import { serializeValue } from '../../src/yaml/serialize.ts';
import { rootContextForKind } from '../../src/oas/context.ts';
import { classifyModel } from '../../src/layout/tree.ts';
import { codePointCompare } from '../../src/util/canon.ts';
import { resolveResourceCollisions, resourceOperationId } from '../../src/layout/naming.ts';
import type { RepoPath } from '../../src/store/store.ts';
import { writeTree } from './treeGen.ts';

export { writeTree };

export const VIEW_POOL = ['read', 'summary', 'create', 'update', 'detail', 'export', 'admin', 'public'] as const;
export type ViewName = (typeof VIEW_POOL)[number];

export interface EntityGenOptions {
  seed: number;
  /** entity slots N (a polymorphic slot holds 2-3 subtype entities); derived from `operations` when omitted */
  entities?: number;
  /** views per entity M, 2..8 (default 5) */
  viewsPerEntity?: number;
  /** operation families per entity K (≈ operations per view; default 1) */
  opsPerView?: number;
  /** exact total number of operations (optional) */
  operations?: number;
  /** maximum relations per entity (default 2) */
  relations?: number;
  /** share of slots that are polymorphic groups (default 0.04; never slot 0) */
  polymorphicRate?: number;
  /** share of operation bodies with an inline override projection (default 0.05) */
  overrideRate?: number;
  /** share of relations embedded by the `read` view (default 0.5) */
  embedRate?: number;
  /** fields per entity besides id, name and relations (default [4, 14]) */
  fields?: [number, number];
  /** the hot entity (slot 0): operations that reach it, and how many other entities embed its summary (default 2) */
  hot?: { operations: number; embeddedBy?: number };
  /** tree root (default `api`) */
  root?: string;
  /** `examples.yaml` per entity (default true) */
  examples?: boolean;
}

export interface GeneratedEntity {
  name: string;
  dir: string;
  views: ViewName[];
  relations: Record<string, string>;
  /** fields of the entity (name → schema) */
  fields: Record<string, Record<string, unknown>>;
  /** polymorphic group this entity is a subtype of */
  group?: string;
  /** entities whose views this entity's views embed */
  embeds: string[];
}

export interface GeneratedOperation {
  operationId: string;
  route: string;
  file: RepoPath;
  entity: string;
  /** view component names the operation references directly */
  views: string[];
  /** entities the operation's bodies reach (directly or through embedded views) */
  reaches: string[];
  override?: 'tighten' | 'exclude';
}

export interface EntityGenStats {
  slots: number;
  entities: number;
  polymorphicGroups: number;
  views: number;
  operations: number;
  overrides: number;
  envelopes: number;
  examples: number;
  relations: number;
  embeddings: number;
  hotEntity?: string;
  /** operations whose bodies reach the hot entity */
  hotReach: number;
  /** of those, operations that reference a hot view directly */
  hotDirect: number;
  modelFiles: number;
  operationFiles: number;
  schemaFiles: number;
  files: number;
  bytes: number;
}

export interface EntityGenResult {
  files: Map<RepoPath, string>;
  stats: EntityGenStats;
  entities: Map<string, GeneratedEntity>;
  operations: GeneratedOperation[];
  /** the manifest text (`aspec.yaml`) */
  manifest: string;
  root: string;
}

/** mulberry32 */
function rngOf(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ADJ = ['Amber', 'Bold', 'Brisk', 'Calm', 'Clear', 'Coral', 'Crisp', 'Dusty', 'Eager', 'Fair', 'Fleet', 'Frosty', 'Gentle', 'Glossy', 'Grand', 'Hazy', 'Humble', 'Ivory', 'Jolly', 'Keen', 'Lively', 'Lunar', 'Mellow', 'Misty', 'Noble', 'Olive', 'Pastel', 'Plain', 'Quiet', 'Rapid', 'Rustic', 'Sandy', 'Silent', 'Solar', 'Steady', 'Sunny', 'Tidy', 'Upbeat', 'Vivid', 'Windy'];
const NOUN = ['Account', 'Agent', 'Album', 'Asset', 'Badge', 'Basket', 'Batch', 'Booking', 'Branch', 'Budget', 'Campaign', 'Card', 'Carrier', 'Catalog', 'Channel', 'Claim', 'Client', 'Contract', 'Coupon', 'Device', 'Dispute', 'Document', 'Driver', 'Event', 'Invoice', 'Journey', 'Ledger', 'License', 'Locker', 'Meter', 'Mission', 'Notice', 'Offer', 'Parcel', 'Payout', 'Permit', 'Policy', 'Product', 'Profile', 'Quote', 'Receipt', 'Refund', 'Region', 'Reward', 'Route', 'Sensor', 'Session', 'Shipment', 'Station', 'Survey', 'Ticket', 'Token', 'Transfer', 'Venue', 'Vessel', 'Voucher', 'Wallet', 'Warehouse', 'Widget'];
const FIELD_POOL: [string, Record<string, unknown>][] = [
  ['description', { type: 'string', maxLength: 1024 }], ['label', { type: 'string', minLength: 1, maxLength: 64 }],
  ['code', { type: 'string', pattern: '^[A-Z0-9_]{2,16}$' }], ['count', { type: 'integer', minimum: 0 }],
  ['amount', { type: 'number', minimum: 0 }], ['enabled', { type: 'boolean' }], ['priority', { type: 'integer', minimum: 0, maximum: 100 }],
  ['ratio', { type: 'number', minimum: 0, maximum: 1 }], ['comment', { type: ['string', 'null'], maxLength: 512 }],
  ['digits', { type: 'integer', minimum: 0, maximum: 20 }], ['currency', { type: 'string', minLength: 3, maxLength: 3 }],
  ['externalRef', { type: 'string', maxLength: 128 }], ['validFrom', { type: 'string', format: 'date-time' }],
  ['validTo', { type: 'string', format: 'date-time' }], ['limit', { type: 'integer', minimum: 0, maximum: 1000000 }],
  ['weight', { type: 'number', minimum: 0, maximum: 1000 }], ['email', { type: 'string', format: 'email', maxLength: 254 }],
  ['timezone', { type: 'string', maxLength: 64 }], ['notes', { type: 'string', maxLength: 2048 }], ['visible', { type: 'boolean' }],
];
const ENUM_NAMES = ['Status', 'Kind', 'Mode', 'Tier', 'Level', 'Phase', 'Reason', 'Region'];
const ENUM_VALUES = ['active', 'inactive', 'pending', 'archived', 'draft', 'closed', 'open', 'failed', 'done', 'unknown'];
const SCOPES = ['tenants', 'accounts', 'regions', 'projects', 'workspaces', 'groups', 'teams', 'sites', 'zones', 'partners', 'brokers', 'desks', 'books', 'venues', 'channels', 'markets', 'clusters', 'servers'];
const VARIANTS = ['Email', 'Ftp', 'Webhook', 'Sms', 'Slack'];

const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
const camel = (s: string) => s[0]!.toLowerCase() + s.slice(1);
const plural = (w: string) => (/(s|x|ch|sh)$/.test(w) ? `${w}es` : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`);
const singularScope = (s: string) => s.replace(/\d+$/, '').replace(/ies$/, 'y').replace(/(ch|sh|x)es$/, '$1').replace(/s$/, '');

type Body = { kind: 'view'; entity: string; view: ViewName } | { kind: 'envelope'; file: string; entity: string } | { kind: 'union'; file: string; group: string } | { kind: 'array-union'; file: string; group: string };
interface OpPlan { method: string; path: string; folder: string; slot: number; family: number; req?: Body; res?: Body; status: string }

interface Slot { index: number; base: string; entities: string[]; polymorphic: boolean; views: ViewName[] }

export function generateEntityTree(o: EntityGenOptions): EntityGenResult {
  const rnd = rngOf(o.seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const root = o.root ?? 'api';
  const M = Math.max(2, Math.min(8, o.viewsPerEntity ?? 5));
  const K = Math.max(1, o.opsPerView ?? 1);
  const maxRel = o.relations ?? 2;
  const polyRate = o.polymorphicRate ?? 0.04;
  const overrideRate = o.overrideRate ?? 0.05;
  const embedRate = o.embedRate ?? 0.5;
  const [fMin, fMax] = o.fields ?? [4, 14];
  const withExamples = o.examples !== false;
  const views: ViewName[] = VIEW_POOL.slice(0, M) as ViewName[];
  const opsPerFamily = familyOps(views).length;
  const hotTarget = o.hot?.operations;
  let N = o.entities ?? 0;
  if (!N) {
    const nonHot = (o.operations ?? 50 * opsPerFamily) - (hotTarget ?? 0);
    N = Math.max(1, Math.ceil(nonHot / (K * opsPerFamily))) + (hotTarget !== undefined ? 1 : 0);
  }

  const files = new Map<RepoPath, string>();
  const put = (rel: string, value: unknown) => {
    const kind = rel === 'openapi.yaml' ? 'root' : rel.startsWith('model/') ? classifyModel(rel).kind : rel.startsWith('shared/errors/') ? 'shared-error' : rel.startsWith('shared/enums/') ? 'shared-enum' : rel.includes('/_schemas/') ? 'local-schema' : 'operation';
    files.set(`${root}/${rel}`, serializeValue(value, rootContextForKind(kind), {}));
  };
  const up = (fileRel: string) => '../'.repeat(fileRel.split('/').length - 1);

  // names
  const taken = new Set<string>();
  const nameOf = (i: number): string => {
    let n = `${ADJ[(i * 7 + Math.floor(rnd() * 3)) % ADJ.length]}${NOUN[(i * 13 + Math.floor(rnd() * 5)) % NOUN.length]}`;
    let k = 2;
    const b = n;
    while (taken.has(n)) n = `${b}${k++}`;
    taken.add(n);
    return n;
  };

  // shared: error model and enums
  const enums: { name: string; values: string[] }[] = [];
  for (let i = 0; i < Math.max(2, Math.min(40, Math.ceil(N / 20))); i++) {
    const name = `${NOUN[(i * 11) % NOUN.length]}${ENUM_NAMES[i % ENUM_NAMES.length]}${i >= NOUN.length ? i : ''}`;
    const k = 2 + Math.floor(rnd() * 4);
    const s = Math.floor(rnd() * ENUM_VALUES.length);
    const values = Array.from({ length: k }, (_, j) => ENUM_VALUES[(s + j) % ENUM_VALUES.length]!);
    enums.push({ name, values });
    put(`shared/enums/${name}.yaml`, { type: 'string', enum: values });
  }
  put('shared/errors/ApiError.yaml', { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' }, details: { type: 'object', additionalProperties: { type: 'string' } } } });

  // slots and entities
  const slots: Slot[] = [];
  const entities = new Map<string, GeneratedEntity>();
  const order: string[] = [];
  let polyGroups = 0;
  let relationCount = 0;
  let embedCount = 0;
  const hotEmbedders = new Set<string>();
  const hotEmbedMax = hotTarget !== undefined ? (o.hot?.embeddedBy ?? 2) : Infinity;
  for (let i = 0; i < N; i++) {
    const base = nameOf(i);
    const poly = i > 0 && rnd() < polyRate;
    if (poly) {
      polyGroups++;
      const nv = 2 + Math.floor(rnd() * 2);
      const start = Math.floor(rnd() * VARIANTS.length);
      const subs: string[] = [];
      for (let v = 0; v < nv; v++) {
        const variant = VARIANTS[(start + v) % VARIANTS.length]!;
        const name = `${base}${variant}`;
        taken.add(name);
        const fields: Record<string, Record<string, unknown>> = {
          id: { type: 'integer', minimum: 1, readOnly: true },
          name: { type: 'string', minLength: 1, maxLength: 200 },
          kind: { type: 'string', const: variant.toLowerCase() },
        };
        for (const [fname, schema] of pickFields(rnd, 2, 5)) fields[`${camel(variant)}${fname[0]!.toUpperCase()}${fname.slice(1)}`] = schema;
        entities.set(name, { name, dir: `model/${name}`, views: ['read', 'create'], relations: {}, fields, group: base, embeds: [] });
        order.push(name);
        subs.push(name);
      }
      slots.push({ index: i, base, entities: subs, polymorphic: true, views: ['read', 'create'] });
      continue;
    }
    const fields: Record<string, Record<string, unknown>> = {
      id: { type: 'integer', minimum: 1, readOnly: true },
      name: { type: 'string', minLength: 1, maxLength: 200, description: `Name of the ${kebab(base).replace(/-/g, ' ')}` },
    };
    for (const [fname, schema] of pickFields(rnd, fMin, fMax)) fields[fname] = schema;
    if (rnd() < 0.5 && enums.length) fields.status = { $ref: `../../shared/enums/${pick(enums).name}.yaml` };
    if (rnd() < 0.1) fields.secret = { type: 'string', maxLength: 256, writeOnly: true };
    const relations: Record<string, string> = {};
    const embeds: string[] = [];
    const candidates = order.filter((e) => !entities.get(e)!.group);
    const nr = candidates.length ? Math.floor(rnd() * (maxRel + 1)) : 0;
    for (let r = 0; r < nr; r++) {
      const target = pick(candidates);
      const fname = `${camel(target)}Id`;
      if (fname in fields) continue;
      fields[fname] = { type: 'integer', minimum: 1, 'x-aspec-relation': target };
      relations[fname] = target;
      relationCount++;
      const isHot = target === slots[0]?.base && hotTarget !== undefined;
      if (rnd() < embedRate && (!isHot || hotEmbedders.size < hotEmbedMax)) {
        embeds.push(target);
        if (isHot) hotEmbedders.add(base);
      }
    }
    fields.updatedAt = { type: 'integer', format: 'int64', readOnly: true, description: 'Unix time' };
    entities.set(base, { name: base, dir: `model/${base}`, views, relations, fields, embeds });
    order.push(base);
    slots.push({ index: i, base, entities: [base], polymorphic: false, views });
  }

  // entity, view and example files
  let viewCount = 0;
  const viewRequired = new Map<string, string[]>();
  let exampleCount = 0;
  for (const e of entities.values()) {
    const { name, fields } = e;
    put(`${e.dir}/${name}.yaml`, { 'x-aspec-entity': { name }, title: kebab(name).replace(/-/g, ' '), type: 'object', properties: fields });
    const scalar = Object.keys(fields).filter((f) => f !== 'id' && f !== 'name' && f !== 'updatedAt' && f !== 'kind' && !e.relations[f] && f !== 'secret');
    const tightenable = scalar.find((f) => typeof fields[f]!.maxLength === 'number' && (fields[f]!.maxLength as number) > 8) ?? 'name';
    const tightenTo = Math.max(1, Math.floor(((fields[tightenable]!.maxLength as number) ?? 200) / 2));
    const relEmbed = (target: string, view: ViewName) => ({ $ref: `../../${target}/views/${view}.yaml` });
    for (const v of e.views) {
      let over: Record<string, unknown> = {};
      if (e.group) {
        over = v === 'read' ? { required: ['id', 'kind', 'name'] } : { required: ['kind', 'name'] };
      } else if (v === 'read') {
        const props: Record<string, unknown> = {};
        for (const t of e.embeds) { props[camel(t)] = relEmbed(t, 'summary'); embedCount++; }
        over = { required: ['id', 'name', ...scalar.slice(0, 2)].sort(codePointCompare), ...(Object.keys(props).length ? { properties: props } : {}) };
      } else if (v === 'summary') {
        const props: Record<string, unknown> = {};
        for (const f of Object.keys(fields)) if (f !== 'id' && f !== 'name') props[f] = false;
        over = { required: ['id', 'name'], properties: props };
      } else if (v === 'create') {
        const props: Record<string, unknown> = { [tightenable]: { maxLength: tightenTo } };
        const rel = Object.keys(e.relations)[0];
        if (rel && Object.keys(e.relations).length > 1) props[rel] = false;
        over = { required: ['name', ...scalar.slice(0, 1)].sort(codePointCompare), properties: props };
      } else if (v === 'update') {
        over = { properties: { [tightenable]: { maxLength: tightenTo } } };
      } else if (v === 'detail') {
        const props: Record<string, unknown> = {};
        for (const t of Object.values(e.relations)) { props[camel(t)] = relEmbed(t, 'read'); embedCount++; }
        over = { required: ['id', 'name'], ...(Object.keys(props).length ? { properties: props } : {}) };
      } else if (v === 'export') {
        const props: Record<string, unknown> = {};
        for (const f of scalar.slice(Math.ceil(scalar.length / 2))) props[f] = false;
        over = { required: ['id', 'name'], ...(Object.keys(props).length ? { properties: props } : {}) };
      } else if (v === 'admin') {
        over = { required: Object.keys(fields).filter((f) => f !== 'secret').sort(codePointCompare) };
      } else if (v === 'public') {
        const props: Record<string, unknown> = {};
        for (const f of Object.keys(e.relations)) props[f] = false;
        props.updatedAt = false;
        over = { required: ['name'], properties: props };
      }
      viewRequired.set(`${name}/${v}`, Array.isArray(over.required) ? (over.required as string[]) : []);
      put(`${e.dir}/views/${v}.yaml`, { allOf: [{ $ref: `../${name}.yaml` }, over] });
      viewCount++;
    }
    if (withExamples) {
      const rec = (i: number) => Object.fromEntries(Object.entries(fields).filter(([f, s]) => !s.writeOnly || f === 'secret').map(([f, s]) => [f, exampleValue(f, s, i, enums, name)]));
      put(`${e.dir}/examples.yaml`, { first: rec(1), second: rec(2) });
      exampleCount++;
    }
  }

  // reach: entities reached through a view (own entity plus embedded views, transitively)
  const viewReach = (entity: string, view: ViewName, seen = new Set<string>()): Set<string> => {
    const out = new Set<string>([entity]);
    const e = entities.get(entity)!;
    const key = `${entity}/${view}`;
    if (seen.has(key)) return out;
    seen.add(key);
    if (view === 'read') for (const t of e.embeds) for (const x of viewReach(t, 'summary', seen)) out.add(x);
    if (view === 'detail') for (const t of Object.values(e.relations)) for (const x of viewReach(t, 'read', seen)) out.add(x);
    return out;
  };
  const bodyReach = (b: Body | undefined): Set<string> => {
    if (!b) return new Set();
    if (b.kind === 'view' || b.kind === 'envelope') return viewReach(b.entity, b.kind === 'envelope' ? 'summary' : b.view);
    return new Set(slots.find((s) => s.base === b.group)!.entities);
  };

  // operation planning
  const familyPlan = (slot: Slot, f: number): OpPlan[] => {
    const res = kebab(slot.base);
    const pl = plural(res);
    let prefix = '/api/v1';
    let folder = `paths/v1`;
    if (f > 0) {
      const scope = SCOPES[(f - 1) % SCOPES.length]! + (f - 1 >= SCOPES.length ? String(Math.floor((f - 1) / SCOPES.length) + 1) : '');
      prefix += `/${scope}/{${singularScope(scope)}_id}`;
      folder += `/${scope}`;
    }
    const coll = `${prefix}/${pl}`;
    folder += `/${pl}`;
    const item = `${coll}/{${res.replace(/-/g, '_')}_id}`;
    const ops: OpPlan[] = [];
    const op = (method: string, path: string, req: Body | undefined, resB: Body | undefined, status: string, sub?: string) =>
      ops.push({ method, path, folder: sub ? `${folder}/${sub}` : folder, slot: slot.index, family: f, ...(req ? { req } : {}), ...(resB ? { res: resB } : {}), status });
    if (slot.polymorphic) {
      const u = `${folder}/_schemas/${slot.base}Variant${f || ''}.yaml`;
      const uc = `${folder}/_schemas/${slot.base}VariantCreate${f || ''}.yaml`;
      op('GET', coll, undefined, { kind: 'array-union', file: u, group: slot.base }, '200');
      op('POST', coll, { kind: 'union', file: uc, group: slot.base }, { kind: 'union', file: u, group: slot.base }, '201');
      op('GET', item, undefined, { kind: 'union', file: u, group: slot.base }, '200');
      op('DELETE', item, undefined, undefined, '204');
      return ops;
    }
    const e = slot.base;
    const has = (v: ViewName) => slot.views.includes(v);
    for (const step of familyOps(slot.views)) {
      if (step === 'list') op('GET', coll, undefined, { kind: 'envelope', file: `${folder}/_schemas/${e}List${f || ''}.yaml`, entity: e }, '200');
      else if (step === 'create') op('POST', coll, { kind: 'view', entity: e, view: 'create' }, { kind: 'view', entity: e, view: 'read' }, '201');
      else if (step === 'get') op('GET', item, undefined, { kind: 'view', entity: e, view: 'read' }, '200');
      else if (step === 'update') op('PUT', item, { kind: 'view', entity: e, view: has('update') ? 'update' : 'create' }, { kind: 'view', entity: e, view: 'read' }, '200');
      else if (step === 'delete') op('DELETE', item, undefined, undefined, '204');
      else op('GET', `${item}/${step}`, undefined, { kind: 'view', entity: e, view: step as ViewName }, '200', step);
    }
    return ops;
  };

  const plans: OpPlan[] = [];
  const familiesOf = new Map<number, number>();
  const nextFamily = (s: Slot) => { const f = familiesOf.get(s.index) ?? 0; familiesOf.set(s.index, f + 1); return familyPlan(s, f); };
  const hotSlot = hotTarget !== undefined ? slots[0] : undefined;
  const others = slots.filter((s) => s !== hotSlot);
  const reachesHot = (p: OpPlan) => !!hotSlot && (bodyReach(p.req).has(hotSlot.base) || bodyReach(p.res).has(hotSlot.base));
  const total = o.operations;
  let budget = total !== undefined ? total - (hotTarget ?? 0) : others.length * K * opsPerFamily;
  const takeFamily = (s: Slot, limit: number): number => {
    const fam = nextFamily(s).slice(0, limit);
    plans.push(...fam);
    return fam.length;
  };
  // non-hot slots: K families each first (round-robin), then more until the budget is spent
  let round = 0;
  while (budget > 0 && others.length) {
    let progressed = false;
    for (const s of others) {
      if (budget <= 0) break;
      if (round >= K && total === undefined) break;
      budget -= takeFamily(s, budget);
      progressed = true;
    }
    round++;
    if (!progressed || (total === undefined && round >= K)) break;
  }
  let hotDirectBudget = 0;
  if (hotSlot && hotTarget !== undefined) {
    // operations of other entities that reach the hot entity through embedded views count towards its reach
    const viaEmbed = plans.filter(reachesHot).length;
    hotDirectBudget = Math.max(0, hotTarget - viaEmbed);
    // keep the total exact: the operations that reached the hot entity through embedding are replaced by operations of
    // slots that never reach it
    let extra = total !== undefined ? hotTarget - hotDirectBudget : 0;
    const clean = others.filter((s) => !s.entities.some((e) => hotEmbedders.has(e)) && !s.polymorphic);
    while (extra > 0 && clean.length) {
      for (const s of clean) {
        if (extra <= 0) break;
        const fam = nextFamily(s).filter((p) => !reachesHot(p)).slice(0, extra);
        plans.push(...fam);
        extra -= fam.length;
      }
    }
    // the hot entity's own operations: only those whose bodies reach it (its DELETE operations have no body and are
    // left out, so that the reach and the total stay exact)
    let have = 0;
    while (have < hotDirectBudget) {
      const fam = nextFamily(hotSlot).filter(reachesHot).slice(0, hotDirectBudget - have);
      plans.push(...fam);
      have += fam.length;
    }
  }

  // operation ids (resource rule, collisions resolved) and files
  plans.sort((a, b) => codePointCompare(`${a.path} ${a.method}`, `${b.path} ${b.method}`));
  const items = plans.map((p) => ({ method: p.method, path: p.path, id: resourceOperationId(p.method, p.path) }));
  const fixes = resolveResourceCollisions(items);
  const operations: GeneratedOperation[] = [];
  const written = new Set<string>();
  let overrides = 0;
  let envelopes = 0;
  const tags = new Set<string>();
  plans.forEach((p, i) => {
    const id = fixes.get(i) ?? items[i]!.id;
    const fileRel = `${p.folder}/${id}.yaml`;
    const ups = up(fileRel);
    const slot = slots[p.slot]!;
    const tag = plural(kebab(slot.base));
    tags.add(tag);
    const viewsUsed: string[] = [];
    let override: GeneratedOperation['override'];
    const schemaOf = (b: Body, position: 'request' | 'response'): unknown => {
      if (b.kind === 'view') {
        viewsUsed.push(classifyModel(`model/${b.entity}/views/${b.view}.yaml`).name!);
        const ref = { $ref: `${ups}model/${b.entity}/views/${b.view}.yaml` };
        if (rnd() < overrideRate) {
          const e = entities.get(b.entity)!;
          overrides++;
          if (position === 'request') {
            override = 'tighten';
            return { allOf: [ref, { properties: { name: { maxLength: 100 } } }] };
          }
          const req = viewRequired.get(`${b.entity}/${b.view}`) ?? [];
          const optional = Object.keys(e.fields).filter((f) => f !== 'id' && f !== 'name' && !e.relations[f] && f !== 'secret' && f !== 'kind' && !req.includes(f));
          const drop = optional[optional.length - 1];
          if (drop) { override = 'exclude'; return { allOf: [ref, { properties: { [drop]: false } }] }; }
          overrides--;
        }
        return ref;
      }
      const sFile = b.file;
      if (!written.has(sFile)) {
        written.add(sFile);
        const su = up(sFile);
        if (b.kind === 'envelope') {
          envelopes++;
          viewsUsed.push(classifyModel(`model/${b.entity}/views/summary.yaml`).name!);
          put(sFile, { type: 'object', required: ['items', 'totalCount'], properties: { items: { type: 'array', items: { $ref: `${su}model/${b.entity}/views/summary.yaml` } }, totalCount: { type: 'integer', minimum: 0 } } });
        } else {
          const create = /VariantCreate\d*\.yaml$/.test(sFile);
          const subs = slots.find((s) => s.base === b.group)!.entities;
          const v = create ? 'create' : 'read';
          const mapping = Object.fromEntries(subs.map((n) => [String(entities.get(n)!.fields.kind!.const), `${su}model/${n}/views/${v}.yaml`]));
          put(sFile, { oneOf: subs.map((n) => ({ $ref: `${su}model/${n}/views/${v}.yaml` })), discriminator: { propertyName: 'kind', mapping } });
        }
      } else if (b.kind === 'envelope') viewsUsed.push(classifyModel(`model/${b.entity}/views/summary.yaml`).name!);
      if (b.kind === 'union' || b.kind === 'array-union') {
        const subs = slots.find((s) => s.base === b.group)!.entities;
        const create = /VariantCreate\d*\.yaml$/.test(sFile);
        for (const n of subs) viewsUsed.push(classifyModel(`model/${n}/views/${create ? 'create' : 'read'}.yaml`).name!);
      }
      const rel = `./_schemas/${sFile.slice(sFile.lastIndexOf('/') + 1)}`;
      const fromOp = p.folder === sFile.slice(0, sFile.indexOf('/_schemas/')) ? rel : `${ups}${sFile}`;
      return b.kind === 'array-union' ? { type: 'array', items: { $ref: fromOp } } : { $ref: fromOp };
    };
    const params = [...p.path.matchAll(/\{([^}]+)\}/g)].map((m) => ({ name: m[1]!, in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }));
    const errRef = () => ({ $ref: `${ups}shared/errors/ApiError.yaml` });
    const responses: Record<string, unknown> = {};
    if (p.res) responses[p.status] = { description: 'OK', content: { 'application/json': { schema: schemaOf(p.res, 'response') } } };
    else responses[p.status] = { description: p.status === '204' ? 'Deleted' : 'OK' };
    if (p.req) responses['400'] = { description: 'Bad request', content: { 'application/json': { schema: errRef() } } };
    if (params.length) responses['404'] = { description: 'Not found', content: { 'application/json': { schema: errRef() } } };
    const value: Record<string, unknown> = {
      'x-aspec-route': `${p.method} ${p.path}`,
      summary: `${p.method === 'GET' ? 'Get' : p.method === 'POST' ? 'Create' : p.method === 'PUT' ? 'Update' : 'Delete'} ${kebab(slot.base).replace(/-/g, ' ')}${p.method === 'GET' && !p.path.endsWith('_id}') && !/\/(detail|export|admin|public)$/.test(p.path) ? ' list' : ''}`,
      tags: [tag],
      ...(params.length ? { parameters: params } : {}),
      ...(p.req ? { requestBody: { required: true, content: { 'application/json': { schema: schemaOf(p.req, 'request') } } } } : {}),
      responses,
    };
    if (p.method === 'GET' && p.res?.kind === 'envelope') value.parameters = [...params, { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 1000 } }, { name: 'skip', in: 'query', schema: { type: 'integer', minimum: 0 } }];
    put(fileRel, value);
    const reaches = new Set([...bodyReach(p.req), ...bodyReach(p.res)]);
    operations.push({ operationId: id, route: `${p.method} ${p.path}`, file: `${root}/${fileRel}`, entity: slot.base, views: [...new Set(viewsUsed)].sort(codePointCompare), reaches: [...reaches].sort(codePointCompare), ...(override ? { override } : {}) });
  });

  put('openapi.yaml', { openapi: '3.1.0', info: { title: 'Generated entity API', version: '1.0.0' }, servers: [{ url: 'https://api.example.com' }], tags: [...tags].sort(codePointCompare).map((name) => ({ name })) });
  const manifest = serializeValue({ format: 1, name: 'generated-entity-api', dialect: '3.1', layout: { root, style: 'paths', pathsDir: 'paths', stripPathPrefix: '/api', rootIndex: false } }, 'Opaque');
  files.set('aspec.yaml', manifest);

  const sorted = new Map([...files].sort((a, b) => codePointCompare(a[0], b[0])));
  const hotName = hotSlot?.base;
  const hotOps = hotName ? operations.filter((x) => x.reaches.includes(hotName)) : [];
  let bytes = 0;
  for (const t of sorted.values()) bytes += Buffer.byteLength(t);
  const paths = [...sorted.keys()];
  const stats: EntityGenStats = {
    slots: slots.length, entities: entities.size, polymorphicGroups: polyGroups, views: viewCount, operations: operations.length, overrides, envelopes,
    examples: exampleCount, relations: relationCount, embeddings: embedCount, ...(hotName ? { hotEntity: hotName } : {}),
    hotReach: hotOps.length, hotDirect: hotName ? hotOps.filter((x) => x.entity === hotName).length : 0,
    modelFiles: paths.filter((p) => p.startsWith(`${root}/model/`)).length,
    operationFiles: operations.length,
    schemaFiles: paths.filter((p) => (p.startsWith(`${root}/model/`) && !p.endsWith('/examples.yaml')) || p.includes('/_schemas/') || p.startsWith(`${root}/shared/`)).length,
    files: sorted.size, bytes,
  };
  return { files: sorted, stats, entities, operations, manifest, root };
}

/** Operation steps of one family for an entity's views. */
function familyOps(views: readonly ViewName[]): string[] {
  const has = (v: ViewName) => views.includes(v);
  const out = ['list', 'get'];
  if (has('create')) out.push('create', 'delete');
  if (has('update')) out.push('update');
  for (const v of ['detail', 'export', 'admin', 'public'] as const) if (has(v)) out.push(v);
  return out;
}

function pickFields(rnd: () => number, min: number, max: number): [string, Record<string, unknown>][] {
  const n = min + Math.floor(rnd() * (max - min + 1));
  const idx = FIELD_POOL.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [idx[i], idx[j]] = [idx[j]!, idx[i]!]; }
  return idx.slice(0, Math.min(n, idx.length)).sort((a, b) => a - b).map((i) => [FIELD_POOL[i]![0], { ...FIELD_POOL[i]![1] }]);
}

function exampleValue(field: string, s: Record<string, unknown>, i: number, enums: { name: string; values: string[] }[], entity: string): unknown {
  if (typeof s.$ref === 'string') {
    const n = /([^/]+)\.yaml$/.exec(s.$ref)?.[1];
    return enums.find((e) => e.name === n)?.values[0] ?? 'active';
  }
  if ('const' in s) return s.const;
  const t = Array.isArray(s.type) ? s.type[0] : s.type;
  if (t === 'integer') return typeof s.minimum === 'number' ? Math.max(s.minimum, typeof s.maximum === 'number' ? Math.min(i, s.maximum) : i) : i;
  if (t === 'number') return typeof s.maximum === 'number' ? Math.min(0.5, s.maximum) : 1.5;
  if (t === 'boolean') return i % 2 === 1;
  if (s.format === 'date-time') return `2026-0${i}-01T00:00:00Z`;
  if (s.format === 'email') return `user${i}@example.com`;
  if (typeof s.pattern === 'string') return `CODE${i}`;
  if (field === 'currency') return 'EUR';
  const v = field === 'name' ? `${entity} ${i}` : `${field} ${i}`;
  return typeof s.maxLength === 'number' ? v.slice(0, s.maxLength) : v;
}

/** Files of a generated tree as a plain record (for `new MemoryStore(...)`). */
export function entityTreeGenFiles(o: EntityGenOptions): Record<RepoPath, string> {
  return Object.fromEntries(generateEntityTree(o).files);
}
