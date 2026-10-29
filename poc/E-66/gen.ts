/**
 * Seeded generator of valid migrations on the entity tree (E-66 replay at scale, E-71 changelog volume, E-72 tickets).
 */
import { isPlainObject } from '../../src/util/canon.ts';
import { cloneState, type TreeState } from '../../src/change/state.ts';
import { compile, entitiesOf, endpointsOf } from '../../src/migrate/index.ts';
import { viewsOfEntity, viewRefOf } from '../../src/migrate/model.ts';
import type { Change } from '../../src/migrate/types.ts';

export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const pick = <T>(r: () => number, xs: T[]): T => xs[Math.floor(r() * xs.length)]!;

export interface GenState { k: number }

/** One candidate change on state `s` (may be invalid; the caller validates). */
export function candidate(s: TreeState, r: () => number, g: GenState, kinds?: string[]): [string, Record<string, unknown>] | undefined {
  const ents = [...entitiesOf(s).values()];
  const e = pick(r, ents);
  const fields = Object.keys(((s.files.get(e.file)!.value as Record<string, unknown>).properties ?? {}) as object);
  const field = pick(r, fields);
  const fv = (s.files.get(e.file)!.value as { properties: Record<string, Record<string, unknown>> }).properties[field] ?? {};
  const eps = [...endpointsOf(s).values()];
  const ep = pick(r, eps);
  const views = viewsOfEntity(s, e.name);
  const k = ++g.k;
  const all = kinds ?? ['doc', 'doc', 'tighten', 'loosen', 'addField', 'enum', 'summary', 'param', 'require', 'example', 'viewDoc', 'renameAdded', 'info', 'removeAdded'];
  switch (pick(r, all)) {
    case 'doc': return ['setFieldDoc', { entity: e.name, field, description: `Field ${field} (rev ${k})` }];
    case 'tighten': return typeof fv.maxLength === 'number' && fv.maxLength > 2 ? ['tightenField', { entity: e.name, field, set: { maxLength: fv.maxLength - 1 } }] : typeof fv.maximum === 'number' && fv.maximum > 1 ? ['tightenField', { entity: e.name, field, set: { maximum: fv.maximum - 1 } }] : undefined;
    case 'loosen': return typeof fv.maxLength === 'number' ? ['loosenField', { entity: e.name, field, set: { maxLength: fv.maxLength + 1 } }] : undefined;
    case 'addField': return ['addField', { entity: e.name, field: `f${k}`, schema: { type: 'string', maxLength: 32 } }];
    case 'removeAdded': { const f = fields.find((x) => /^[fg]\d+$/.test(x)); return f ? ['removeField', { entity: e.name, field: f, force: true }] : undefined; }
    case 'renameAdded': { const f = fields.find((x) => /^f\d+$/.test(x)); return f ? ['renameField', { entity: e.name, from: f, to: `g${k}` }] : undefined; }
    case 'enum': return ['addEnumValue', { enum: 'SymbolGroupKind', value: `v${k}` }];
    case 'summary': return ['changeEndpoint', { endpoint: ep.key, ops: [{ setSummary: `Summary ${k}` }] }];
    case 'param': return ep.route.kind === 'path' && ep.route.method === 'GET' ? ['changeEndpoint', { endpoint: ep.key, ops: [{ addParameter: { name: `q${k}`, in: 'query', schema: { type: 'string' } } }] }] : undefined;
    case 'require': { const v = views.length ? pick(r, views) : undefined; const f = fields.find((x) => /^[fg]\d+$/.test(x)); return v && f ? ['requireField', { view: viewRefOf(v), field: f }] : undefined; }
    case 'viewDoc': { const v = views.length ? pick(r, views) : undefined; return v ? ['tightenInView', { view: viewRefOf(v), field, set: { description: `In view ${k}` } }] : undefined; }
    case 'example': { const ex = s.files.get(`${e.dir}/examples.yaml`)?.value; const rec = isPlainObject(ex) ? Object.keys(ex)[0] : undefined; return rec ? ['setExample', { entity: e.name, record: rec, path: `/note${k}`, value: `n${k}` }] : undefined; }
    case 'info': return ['setInfo', { info: { description: `API rev ${k}` } }];
  }
  return undefined;
}

/** A migration of 1..max valid changes on `s`; returns the changes and the state after them. */
export async function genMigration(s: TreeState, r: () => number, g: GenState, max = 3, kinds?: string[]): Promise<{ changes: Change[]; state: TreeState }> {
  const n = 1 + Math.floor(r() * max);
  const changes: Change[] = [];
  let cur = s;
  for (let tries = 0; changes.length < n && tries < 40; tries++) {
    const c = candidate(cur, r, g, kinds);
    if (!c) continue;
    const ch: Change = { id: `c${changes.length + 1}`, op: c[0], args: c[1] };
    const res = await compile(cur, [ch]);
    if (res.failures.length || res.noEffect.length) continue;
    changes.push(ch);
    cur = res.state;
  }
  return { changes, state: cur === s ? cloneState(s) : cur };
}
