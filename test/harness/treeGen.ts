/**
 * POC-H3 synthetic tree generator: a valid canonical ApiSpecTree (HLD §2.1) with N operations and M schema files,
 * seeded and deterministic. Content: CRUD operations over generated resources, webhooks, callbacks, nested local
 * models with realistic depth (up to 6 levels, objects and arrays), copy groups linked with `copy-of`/`copy` header
 * lines, shared enums, simple types and error models, one security scheme and some example files.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { codePointCompare } from '../../src/util/canon.ts';
import { pascal } from '../../src/layout/naming.ts';
import type { LinkKind } from '../../src/yaml/header.ts';
import type { RepoPath } from '../../src/store/store.ts';

export interface GenerateOptions {
  operations: number;
  /** Total schema files (local schemas + shared enums, types and errors). */
  schemaFiles: number;
  seed: number;
  /** Tree root (default `api`). */
  root?: string;
  /** API name in the manifest (default `synthetic-api`). */
  name?: string;
  /** Share of local schemas that become copy-group members (default 0.12). */
  copyRate?: number;
}

export interface GenerateStats {
  operations: number;
  webhooks: number;
  callbacks: number;
  localSchemas: number;
  sharedSchemas: number;
  copyGroups: number;
  copyMembers: number;
  examples: number;
  maxDepth: number;
  files: number;
  bytes: number;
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
const NOUN = ['Account', 'Address', 'Agent', 'Album', 'Asset', 'Badge', 'Basket', 'Batch', 'Booking', 'Branch', 'Budget', 'Campaign', 'Card', 'Carrier', 'Catalog', 'Channel', 'Claim', 'Client', 'Contract', 'Coupon', 'Device', 'Dispute', 'Document', 'Driver', 'Event', 'Invoice', 'Journey', 'Ledger', 'License', 'Locker', 'Meter', 'Mission', 'Notice', 'Offer', 'Parcel', 'Payout', 'Permit', 'Policy', 'Product', 'Profile', 'Quote', 'Receipt', 'Refund', 'Region', 'Reward', 'Route', 'Sensor', 'Session', 'Shipment', 'Station', 'Survey', 'Ticket', 'Token', 'Transfer', 'Venue', 'Vessel', 'Voucher', 'Wallet', 'Warehouse', 'Widget'];
const PROPS = ['Owner', 'Details', 'Summary', 'Limits', 'Settings', 'Contact', 'Location', 'Schedule', 'Pricing', 'Metrics', 'Audit', 'Status', 'Terms', 'Links', 'Tags', 'Notes', 'Window', 'Quota', 'Rating', 'Media', 'Billing', 'Delivery', 'Payment', 'History', 'Options', 'Rules', 'Target', 'Source', 'Period', 'Totals'];
const SCALARS: [string, object][] = [
  ['name', { type: 'string', maxLength: 200 }], ['description', { type: 'string' }], ['count', { type: 'integer', minimum: 0 }],
  ['amount', { type: 'number', minimum: 0 }], ['enabled', { type: 'boolean' }], ['label', { type: 'string', maxLength: 64 }],
  ['createdAt', { type: 'string', format: 'date-time' }], ['priority', { type: 'integer', minimum: 1, maximum: 10 }],
  ['ratio', { type: 'number', minimum: 0, maximum: 1 }], ['comment', { type: ['string', 'null'] }],
];
const ENUM_SUFFIX = ['Status', 'Kind', 'Mode', 'Tier', 'Level', 'Phase', 'Channel', 'Reason'];
const TYPE_SUFFIX: [string, object][] = [['Id', { type: 'string', format: 'uuid' }], ['Code', { type: 'string', pattern: '^[A-Z]{3}[0-9]{3}$' }], ['Ref', { type: 'string', maxLength: 40 }], ['Amount', { type: 'number', minimum: 0 }], ['Count', { type: 'integer', minimum: 0 }], ['Date', { type: 'string', format: 'date' }]];
const ENUM_VALUES = ['active', 'inactive', 'pending', 'archived', 'draft', 'closed', 'open', 'failed', 'done', 'unknown'];

interface Model {
  name: string;
  op: string;
  depth: number;
  props: Record<string, unknown>;
  required: string[];
  attachable: boolean;
  links: { kind: LinkKind; target: string }[];
  copyOf?: Model;
  copies: Model[];
  suffix: string;
  isOrigin?: boolean;
}

export function generateTree(o: GenerateOptions): Map<RepoPath, string> {
  return generateTreeWithStats(o).files;
}

export function generateTreeWithStats(o: GenerateOptions): { files: Map<RepoPath, string>; stats: GenerateStats } {
  const rnd = rngOf(o.seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const root = o.root ?? 'api';
  const copyRate = o.copyRate ?? 0.12;
  const out = new Map<RepoPath, string>();
  const put = (rel: string, v: unknown, ctx: string, links: { kind: LinkKind; target: string }[] = []) => out.set(`${root}/${rel}`, serializeValue(v, ctx, { links }));
  const taken = new Set<string>();
  const unique = (n: string): string => {
    let c = n; let i = 2;
    while (taken.has(c.toLowerCase())) c = `${n}${i++}`;
    taken.add(c.toLowerCase());
    return c;
  };
  const stats: GenerateStats = { operations: 0, webhooks: 0, callbacks: 0, localSchemas: 0, sharedSchemas: 0, copyGroups: 0, copyMembers: 0, examples: 0, maxDepth: 0, files: 0, bytes: 0 };

  // shared categories
  const sharedCount = Math.min(o.schemaFiles - o.operations > 20 ? Math.max(12, Math.round(o.schemaFiles * 0.01)) : 6, Math.max(6, o.schemaFiles - o.operations));
  const nEnums = Math.max(2, Math.round(sharedCount * 0.4));
  const nErrors = Math.max(3, Math.round(sharedCount * 0.15));
  const nTypes = Math.max(1, sharedCount - nEnums - nErrors);
  const enums: string[] = [];
  const types: string[] = [];
  const errors: string[] = [];
  enums.push(unique('ErrorCode'));
  put(`shared/enums/${enums[0]}.yaml`, { type: 'string', enum: ['invalid', 'not_found', 'conflict', 'internal'] }, 'Schema');
  for (let i = 1; i < nEnums; i++) {
    const n = unique(`${NOUN[i % NOUN.length]}${ENUM_SUFFIX[Math.floor(i / NOUN.length) % ENUM_SUFFIX.length]}`);
    const k = 2 + Math.floor(rnd() * 6);
    const start = Math.floor(rnd() * ENUM_VALUES.length);
    const vals = Array.from({ length: k }, (_, j) => ENUM_VALUES[(start + j) % ENUM_VALUES.length]!);
    put(`shared/enums/${n}.yaml`, { type: 'string', enum: vals, ...(rnd() < 0.3 ? { description: `${n} values.` } : {}) }, 'Schema');
    enums.push(n);
  }
  for (let i = 0; i < nTypes; i++) {
    const [suf, schema] = TYPE_SUFFIX[Math.floor(i / NOUN.length) % TYPE_SUFFIX.length]!;
    const n = unique(`${NOUN[i % NOUN.length]}${suf}`);
    put(`shared/types/${n}.yaml`, schema, 'Schema');
    types.push(n);
  }
  errors.push(unique('Error'), unique('FieldError'), unique('ValidationError'));
  put(`shared/errors/${errors[0]}.yaml`, { type: 'object', required: ['code', 'message'], properties: { code: { $ref: `../enums/${enums[0]}.yaml` }, message: { type: 'string' }, traceId: { type: 'string' } } }, 'Schema');
  put(`shared/errors/${errors[1]}.yaml`, { type: 'object', required: ['field'], properties: { field: { type: 'string' }, message: { type: 'string' } } }, 'Schema');
  put(`shared/errors/${errors[2]}.yaml`, { type: 'object', required: ['code', 'errors'], properties: { code: { $ref: `../enums/${enums[0]}.yaml` }, errors: { type: 'array', items: { $ref: `./${errors[1]}.yaml` } } } }, 'Schema');
  for (let i = 3; i < nErrors; i++) {
    const n = unique(`${NOUN[i % NOUN.length]}Error`);
    put(`shared/errors/${n}.yaml`, { type: 'object', required: ['code'], properties: { code: { $ref: `../enums/${enums[0]}.yaml` }, detail: { type: 'string' } } }, 'Schema');
    errors.push(n);
  }
  stats.sharedSchemas = enums.length + types.length + errors.length;
  put('shared/securitySchemes/OAuth2.yaml', { type: 'oauth2', flows: { clientCredentials: { tokenUrl: 'https://auth.example.com/token', scopes: { read: 'Read access', write: 'Write access' } } } }, 'SecurityScheme');

  // operations
  type Slot = 'list' | 'create' | 'get' | 'update' | 'delete' | 'webhook';
  const ops: { id: string; slot: Slot; res: string; resPath: string; tag: string; pas: string }[] = [];
  const tags = new Set<string>();
  let res = 0; let slotIdx = 0;
  const SLOTS: Slot[] = ['list', 'create', 'get', 'update', 'delete'];
  const resName = (r: number) => { const a = ADJ[r % ADJ.length]!; const n = NOUN[Math.floor(r / ADJ.length) % NOUN.length]!; const k = Math.floor(r / (ADJ.length * NOUN.length)); return { name: `${a}${n}${k ? k + 1 : ''}`, path: `${a.toLowerCase()}-${n.toLowerCase()}s${k ? k + 1 : ''}` }; };
  for (let i = 0; i < o.operations; i++) {
    const r = resName(res);
    const ver = res % 3 === 2 ? 'v2' : 'v1';
    let slot: Slot;
    if (i % 29 === 28) slot = 'webhook';
    else { slot = SLOTS[slotIdx]!; slotIdx++; if (slotIdx === SLOTS.length) { slotIdx = 0; res++; } }
    const verb = { list: 'List', create: 'Create', get: 'Get', update: 'Update', delete: 'Delete', webhook: '' }[slot];
    const id = slot === 'webhook' ? unique(`on${r.name}Changed`) : unique(`${ver}${verb}${r.name}`);
    const tag = r.path;
    tags.add(tag);
    ops.push({ id, slot, res: r.name, resPath: `/api/${ver}/${r.path}`, tag, pas: pascal(id) });
  }

  // local schema budget per operation
  const L = Math.max(0, o.schemaFiles - stats.sharedSchemas);
  const weights = ops.map(() => 0.3 + rnd() * rnd() * 3);
  const wsum = weights.reduce((a, b) => a + b, 0);
  const counts = weights.map((w) => Math.max(1, Math.floor((w / wsum) * L)));
  let rem = L - counts.reduce((a, b) => a + b, 0);
  for (let i = 0; rem > 0; i = (i + 1) % counts.length) { counts[i]!++; rem--; }
  for (let i = 0; rem < 0 && counts.some((c) => c > 1); i = (i + 1) % counts.length) if (counts[i]! > 1) { counts[i]!--; rem++; }

  const origins: Model[] = [];
  const allModels: Model[] = [];
  const sharedRef = (up: string) => (rnd() < 0.5 ? `${up}shared/enums/${pick(enums)}.yaml` : `${up}shared/types/${pick(types)}.yaml`);
  const leafProps = (m: Model) => {
    const n = 2 + Math.floor(rnd() * 4);
    for (let j = 0; j < n; j++) {
      const [pn, ps] = pick(SCALARS);
      if (!(pn in m.props)) { m.props[pn] = ps; if (rnd() < 0.3) m.required.push(pn); }
    }
    const refs = rnd() < 0.8 ? 1 + Math.floor(rnd() * 2) : 0;
    for (let j = 0; j < refs; j++) m.props[`ref${j === 0 ? '' : j + 1}${j === 0 ? 'Kind' : 'Value'}`] = { $ref: sharedRef('../../../') };
  };

  ops.forEach((op, i) => {
    const models: Model[] = [];
    const suffixes = new Set<string>();
    const mk = (suffix: string, depth: number, attachable = true): Model => {
      let s = suffix; let k = 2;
      while (suffixes.has(s) || taken.has(`${op.pas}${s}`.toLowerCase())) s = `${suffix}${k++}`;
      suffixes.add(s);
      const m: Model = { name: unique(`${op.pas}${s}`), op: op.id, depth, props: {}, required: [], attachable, links: [], copies: [], suffix: s };
      models.push(m); allModels.push(m);
      stats.maxDepth = Math.max(stats.maxDepth, depth);
      return m;
    };
    let budget = counts[i]!;
    const resp = mk(op.slot === 'webhook' ? 'Event' : 'Response', 1);
    budget--;
    const req = (op.slot === 'create' || op.slot === 'update') && budget > 0 ? (budget--, mk('Request', 1)) : undefined;
    const cb = op.slot === 'create' && budget > 0 && rnd() < 0.25 ? (budget--, mk('StatusEvent', 1)) : undefined;
    if (cb) stats.callbacks++;
    for (; budget > 0; budget--) {
      // copy of an existing origin from another operation
      if (origins.length && rnd() < copyRate) {
        const org = origins[Math.floor(rnd() * origins.length)]!;
        if (org.op !== op.id && org.copies.length < 8 && !suffixes.has(org.suffix) && !taken.has(`${op.pas}${org.suffix}`.toLowerCase())) {
          const parent = pickParent(models, rnd);
          const m = mk(org.suffix, parent.depth + 1, false);
          m.copyOf = org; org.copies.push(m);
          m.props = org.props; m.required = org.required;
          attach(parent, m, rnd);
          continue;
        }
      }
      const parent = pickParent(models, rnd);
      const becomesOrigin = rnd() < copyRate * 0.6;
      const m = mk(PROPS[Math.floor(rnd() * PROPS.length)]!, parent.depth + 1, !becomesOrigin && parent.depth + 1 < 6);
      if (becomesOrigin) { leafProps(m); m.isOrigin = true; origins.push(m); }
      attach(parent, m, rnd);
    }
    for (const m of models) if (!m.copyOf && !m.isOrigin) leafProps(m);

    // operation file
    const idType = `../../shared/types/${types[0]}.yaml`;
    const errs = { '400': { description: 'Bad request', content: { 'application/json': { schema: { $ref: `../../shared/errors/${errors[2]}.yaml` } } } }, default: { description: 'Error', content: { 'application/json': { schema: { $ref: `../../shared/errors/${errors[0]}.yaml` } } } } };
    const success = op.slot === 'create' ? '201' : '200';
    const withExample = rnd() < 0.1 && op.slot !== 'webhook';
    const media: Record<string, unknown> = { schema: { $ref: `./schemas/${resp.name}.yaml` } };
    if (withExample) {
      media.examples = { default: { $ref: `./examples/response-${success}.application-json.default.yaml` } };
      put(`operations/${op.id}/examples/response-${success}.application-json.default.yaml`, { summary: 'Example', value: { name: 'example' } }, 'Example');
      stats.examples++;
    }
    let opVal: Record<string, unknown>;
    if (op.slot === 'webhook') {
      opVal = { 'x-apispectree-webhook': `POST ${op.res.toLowerCase()}.changed`, summary: `${op.res} changed`, tags: [op.tag], requestBody: { content: { 'application/json': { schema: { $ref: `./schemas/${resp.name}.yaml` } } } }, responses: { '200': { description: 'Received' } } };
      stats.webhooks++;
    } else {
      const item = op.slot === 'get' || op.slot === 'update' || op.slot === 'delete';
      const params: unknown[] = [];
      if (item) params.push({ name: 'id', in: 'path', required: true, schema: { $ref: idType } });
      if (op.slot === 'list') params.push({ name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } }, { name: 'cursor', in: 'query', schema: { type: 'string' } });
      if (rnd() < 0.3) params.push({ name: 'X-Request-Id', in: 'header', schema: { $ref: `../../shared/types/${pick(types)}.yaml` } });
      opVal = {
        'x-apispectree-route': `${{ list: 'GET', create: 'POST', get: 'GET', update: 'PATCH', delete: 'DELETE' }[op.slot]} ${op.resPath}${item ? '/{id}' : ''}`,
        summary: `${{ list: 'List', create: 'Create', get: 'Get', update: 'Update', delete: 'Delete' }[op.slot]} ${op.res}`,
        tags: [op.tag],
        ...(params.length ? { parameters: params } : {}),
        ...(req ? { requestBody: { required: true, content: { 'application/json': { schema: { $ref: `./schemas/${req.name}.yaml` } } } } } : {}),
        responses: { [success]: { description: 'Success', content: { 'application/json': media } }, ...(item ? { '404': { description: 'Not found', content: { 'application/json': { schema: { $ref: `../../shared/errors/${errors[0]}.yaml` } } } } } : {}), ...errs },
        ...(cb ? { callbacks: { statusChanged: { '{$request.body#/callbackUrl}': { post: { operationId: `${op.id}StatusChanged`, requestBody: { content: { 'application/json': { schema: { $ref: `./schemas/${cb.name}.yaml` } } } }, responses: { '204': { description: 'Acknowledged' } } } } } } } : {}),
      };
      if (cb && req) req.props.callbackUrl = { type: 'string', format: 'uri' };
    }
    put(`operations/${op.id}/operation.yaml`, opVal, 'Operation');
    stats.operations++;
  });

  // schema files (after all copy groups are known)
  for (const m of allModels) {
    const links: { kind: LinkKind; target: string }[] = [];
    if (m.copyOf) links.push({ kind: 'copy-of', target: `../../${m.copyOf.op}/schemas/${m.copyOf.name}.yaml` });
    for (const c of m.copies) links.push({ kind: 'copy', target: `../../${c.op}/schemas/${c.name}.yaml` });
    if (m.copies.length) stats.copyGroups++;
    if (m.copyOf) stats.copyMembers++;
    const v: Record<string, unknown> = { type: 'object', ...(m.required.length ? { required: [...new Set(m.required)].sort(codePointCompare) } : {}), properties: m.props };
    put(`operations/${m.op}/schemas/${m.name}.yaml`, v, 'Schema', links);
  }
  stats.localSchemas = allModels.length;

  put('openapi.yaml', {
    openapi: '3.1.0',
    info: { title: 'Synthetic API', version: '1.0.0', description: `Generated with seed ${o.seed}: ${o.operations} operations, ${o.schemaFiles} schema files.` },
    servers: [{ url: 'https://api.example.com' }],
    tags: [...tags].sort(codePointCompare).map((name) => ({ name })),
    security: [{ OAuth2: ['read'] }],
  }, 'OpenAPI');
  out.set('apispectree.yaml', serializeValue({ format: 1, name: o.name ?? 'synthetic-api', dialect: '3.1', layout: { root } }, 'Opaque'));

  const sorted = new Map([...out.entries()].sort((a, b) => codePointCompare(a[0], b[0])));
  stats.files = sorted.size;
  for (const t of sorted.values()) stats.bytes += Buffer.byteLength(t);
  return { files: sorted, stats };
}

function pickParent(models: Model[], rnd: () => number): Model {
  const cands = models.filter((m) => m.attachable);
  // Prefer deeper parents slightly to get realistic nesting.
  const i = Math.floor(Math.sqrt(rnd()) * cands.length);
  return cands[Math.min(i, cands.length - 1)]!;
}

function attach(parent: Model, child: Model, rnd: () => number): void {
  let prop = child.suffix.charAt(0).toLowerCase() + child.suffix.slice(1);
  let k = 2;
  while (prop in parent.props) prop = `${prop}${k++}`;
  const ref = { $ref: `./${child.name}.yaml` };
  parent.props[prop] = rnd() < 0.3 ? { type: 'array', items: ref } : ref;
  if (rnd() < 0.4) parent.required.push(prop);
}

/** Write a generated tree to disk (directories created once). */
export function writeTree(dir: string, files: Map<RepoPath, string> | Record<RepoPath, string>): void {
  const entries = files instanceof Map ? [...files.entries()] : Object.entries(files);
  const made = new Set<string>();
  for (const [p, text] of entries) {
    const full = join(dir, p);
    const d = dirname(full);
    if (!made.has(d)) { mkdirSync(d, { recursive: true }); made.add(d); }
    writeFileSync(full, text);
  }
}
