/**
 * The migration file (Migrations design §3): schema, parse, canonical serialization. Each change is written as
 * `{ id, <operation>: args, expect?, skip?, override?, conflict? }`.
 */
import { parse as parseYamlText } from 'yaml';
import { clone, isPlainObject } from '../util/canon.ts';
import { serializeValue } from '../yaml/serialize.ts';
import type { Change, ChangelogEntry, Changelog, Migration } from './types.ts';
import { GENERIC_KEYS } from './normalize.ts';
import { opDef } from './ops/index.ts';

const TOP_KEYS = ['migration', 'ticket', 'title', 'base', 'requires', 'kind', 'changes', 'rebased', 'resolutions', 'applied', 'normalized', 'derived', 'baseline'];

export interface FileProblem { pointer: string; message: string; change?: string }

export interface ParsedMigration { migration?: Migration; problems: FileProblem[] }

function changeFrom(raw: unknown, i: number, problems: FileProblem[]): Change | undefined {
  if (!isPlainObject(raw)) { problems.push({ pointer: `/changes/${i}`, message: 'a change must be a mapping' }); return undefined; }
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (!id) problems.push({ pointer: `/changes/${i}/id`, message: 'a change needs an id' });
  const opKeys = Object.keys(raw).filter((k) => !GENERIC_KEYS.includes(k));
  if (opKeys.length !== 1) { problems.push({ pointer: `/changes/${i}`, message: opKeys.length ? `a change has exactly one operation (found ${opKeys.join(', ')})` : 'a change has no operation', change: id }); return undefined; }
  const op = opKeys[0]!;
  if (!opDef(op)) problems.push({ pointer: `/changes/${i}/${op}`, message: `unknown operation ${op}`, change: id });
  const args = raw[op];
  if (!isPlainObject(args)) { problems.push({ pointer: `/changes/${i}/${op}`, message: 'operation arguments must be a mapping', change: id }); return undefined; }
  const c: Change = { id, op, args: clone(args) };
  for (const k of ['expect', 'skip', 'override'] as const) {
    if (raw[k] === undefined) continue;
    if (!Array.isArray(raw[k]) || (raw[k] as unknown[]).some((x) => !isPlainObject(x) || typeof x.file !== 'string' || typeof x.path !== 'string')) { problems.push({ pointer: `/changes/${i}/${k}`, message: `${k} must be a list of {file, path${k === 'skip' ? '' : ', value'}}`, change: id }); continue; }
    (c as unknown as Record<string, unknown>)[k] = clone(raw[k]);
  }
  if (raw.conflict !== undefined) {
    if (!isPlainObject(raw.conflict) || typeof raw.conflict.id !== 'string') problems.push({ pointer: `/changes/${i}/conflict`, message: 'conflict must be a mapping with an id', change: id });
    else c.conflict = clone(raw.conflict) as unknown as Change['conflict'];
  }
  return c;
}

/** Parse a migration file (MI-001 problems for structure). */
export function parseMigration(text: string): ParsedMigration {
  const problems: FileProblem[] = [];
  let raw: unknown;
  try { raw = parseYamlText(text); } catch (e) { return { problems: [{ pointer: '', message: `not valid YAML: ${(e as Error).message.split('\n')[0]}` }] }; }
  if (!isPlainObject(raw)) return { problems: [{ pointer: '', message: 'a migration file is a mapping' }] };
  for (const k of Object.keys(raw)) if (!TOP_KEYS.includes(k)) problems.push({ pointer: `/${k}`, message: `unknown key ${k}` });
  for (const k of ['migration', 'ticket', 'title']) if (typeof raw[k] !== 'string' || !raw[k]) problems.push({ pointer: `/${k}`, message: `${k} must be a non-empty string` });
  if (raw.base !== undefined && typeof raw.base !== 'string') problems.push({ pointer: '/base', message: 'base must be a string (a sequence number or a pending migration ID)' });
  if (!Array.isArray(raw.changes)) problems.push({ pointer: '/changes', message: 'changes must be a list' });
  const changes = Array.isArray(raw.changes) ? raw.changes.map((c, i) => changeFrom(c, i, problems)).filter((c): c is Change => !!c) : [];
  const ids = new Set<string>();
  for (const c of Array.isArray(raw.changes) ? raw.changes : []) {
    const id = isPlainObject(c) && typeof c.id === 'string' ? c.id : '';
    if (id && ids.has(id)) problems.push({ pointer: '/changes', message: `duplicate change id ${id}`, change: id });
    ids.add(id);
  }
  const m: Migration = { migration: String(raw.migration ?? ''), ticket: String(raw.ticket ?? ''), title: String(raw.title ?? ''), base: typeof raw.base === 'string' ? raw.base : '', changes };
  for (const k of ['requires', 'kind', 'rebased', 'resolutions', 'applied', 'normalized', 'derived', 'baseline'] as const) if (raw[k] !== undefined) (m as unknown as Record<string, unknown>)[k] = clone(raw[k]);
  return { migration: m, problems };
}

export function changeToRaw(c: Change): Record<string, unknown> {
  const out: Record<string, unknown> = { id: c.id, [c.op]: clone(c.args) };
  if (c.expect?.length) out.expect = clone(c.expect);
  if (c.skip?.length) out.skip = clone(c.skip);
  if (c.override?.length) out.override = clone(c.override);
  if (c.conflict) out.conflict = clone(c.conflict);
  return out;
}

/** Canonical text of a migration file (fixed key order, authored order inside operations). */
export function serializeMigration(m: Migration): string {
  const v: Record<string, unknown> = { migration: m.migration, ticket: m.ticket, title: m.title, base: m.base };
  if (m.kind && m.kind !== 'api') v.kind = m.kind;
  if (m.requires?.length) v.requires = clone(m.requires);
  if (m.baseline) v.baseline = clone(m.baseline);
  v.changes = m.changes.map(changeToRaw);
  if (m.rebased?.length) v.rebased = clone(m.rebased);
  if (m.resolutions?.length) v.resolutions = clone(m.resolutions);
  if (m.applied) v.applied = clone(m.applied);
  if (m.normalized) v.normalized = clone(m.normalized);
  if (m.derived) v.derived = clone(m.derived);
  return serializeValue(JSON.parse(JSON.stringify(v)), 'Opaque', {});
}

export function parseChangelog(text: string | undefined): Changelog {
  if (!text) return { format: 1, entries: [] };
  const raw = parseYamlText(text) as { entries?: ChangelogEntry[] } | null;
  return { format: 1, entries: Array.isArray(raw?.entries) ? raw!.entries : [] };
}

export function serializeChangelog(c: Changelog): string {
  return serializeValue(JSON.parse(JSON.stringify({ format: 1, entries: c.entries })), 'Opaque', {});
}

/** `LB-123` + `Add a description` → `LB-123-add-a-description` (pending names have no number, §2). */
export function migrationId(ticket: string, title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').split('-').slice(0, 6).join('-');
  return slug ? `${ticket}-${slug}` : ticket;
}

export function seqString(n: number): string { return String(n).padStart(6, '0'); }
