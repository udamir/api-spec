/**
 * Authoring (Migrations design §5): `aspec migrate new`, the operation writers (`aspec migrate add-field …`, which
 * validate arguments against the preview and append an operation with a new change ID, or edit the author's own
 * earlier operation on the same element in place), and `aspec migrate show`.
 */
import { parse as parseYamlText } from 'yaml';
import { clone, isPlainObject } from '../util/canon.ts';
import type { TreeState } from '../change/state.ts';
import type { Change, Migration, MigrateConfig } from './types.ts';
import { checkArgs, compile } from './normalize.ts';
import { opDef } from './ops/index.ts';
import { migrationId, parseMigration, serializeMigration } from './file.ts';
import { lastSeq, pendingOrder, readPending } from './history.ts';
import { loadConfig, loadState, PENDING_DIR, type Workspace } from './workspace.ts';
import { branchTicket, miFinding } from './rules.ts';
import type { Finding } from '../report/types.ts';
import { nextChangeId } from './check.ts';
import { showElement } from './preview.ts';

/** `aspec migrate new <title>`: the pending migration for the branch's ticket on the current base. */
export function migrateNew(ws: Workspace, o: { title: string; ticket?: string; branch?: string; cfg?: MigrateConfig; mainPending?: string[] }): { path: string; migration: Migration } {
  const cfg = o.cfg ?? loadConfig(ws);
  const ticket = o.ticket ?? branchTicket(o.branch, cfg);
  if (!ticket || !new RegExp(cfg.ticketPattern).test(ticket)) throw new Error('no ticket: name the branch after the ticket or pass --ticket (MI-002)');
  const id = migrationId(ticket, o.title);
  const path = `${PENDING_DIR}/${id}.yaml`;
  if (ws.read(path) !== undefined) throw new Error(`${path} already exists`);
  // X4: while main has a pending migration, the base names it (it has no sequence number yet)
  const mainPending = o.mainPending ?? pendingOrder(ws).map((p) => parseMigration(ws.read(p) ?? '').migration?.migration).filter((x): x is string => !!x);
  const base = mainPending.length ? mainPending[mainPending.length - 1]! : lastSeq(ws);
  const m: Migration = { migration: id, ticket, title: o.title, base, changes: [] };
  ws.writeAll(new Map([[path, serializeMigration(m)]]), 'migrate new');
  return { path, migration: m };
}

const IN_PLACE = new Set(['addField', 'changeField', 'setFieldDoc', 'tightenField', 'loosenField', 'tightenInView', 'setExample', 'changeSchema', 'setEntityMeta', 'setInfo', 'createView', 'createEntity', 'createEndpoint']);

export interface WriteResult { change: Change; mode: 'appended' | 'edited'; findings: Finding[]; written: boolean }

/**
 * Append an operation to the pending migration (or edit the author's own earlier operation on the same element).
 * The operation is validated on the preview: arguments (MI-001) and preconditions (MI-003); nothing is written when
 * it fails.
 */
export async function addOperation(ws: Workspace, op: string, args: Record<string, unknown>, o: { path?: string; base?: TreeState; expect?: Change['expect'] } = {}): Promise<WriteResult> {
  const p = readPending(ws, o.path);
  if (!p) throw new Error('no pending migration: run aspec migrate new');
  const m = clone(p.migration);
  const def = opDef(op);
  let change: Change = { id: nextChangeId(m.changes), op, args: clone(args), ...(o.expect ? { expect: o.expect } : {}) };
  const bad = checkArgs(change);
  if (bad) return { change, mode: 'appended', findings: [miFinding('MI-001', p.path, change.id, { reason: bad })], written: false };
  let mode: WriteResult['mode'] = 'appended';
  const key = def?.target?.(args);
  const own = key && IN_PLACE.has(op) ? m.changes.findIndex((c) => c.op === op && opDef(c.op)?.target?.(c.args) === key) : -1;
  if (own >= 0) {
    const prev = m.changes[own]!;
    const merged = ['tightenField', 'loosenField', 'tightenInView'].includes(op) ? { ...prev.args, set: { ...(prev.args.set as object), ...(args.set as object) } } : op === 'setEntityMeta' || op === 'setInfo' ? { ...prev.args, ...args } : clone(args);
    change = { ...prev, args: merged };
    m.changes[own] = change;
    mode = 'edited';
  } else m.changes.push(change);
  const base = o.base ?? await loadState(ws);
  const r = await compile(base, m.changes);
  if (r.failures.length) {
    const f = r.failures[0]!;
    return { change, mode, findings: [miFinding(f.code === 'args' || f.code === 'unknown-op' ? 'MI-001' : 'MI-003', p.path, f.change, { reason: f.message })], written: false };
  }
  ws.writeAll(new Map([[p.path, serializeMigration(m)]]), 'migrate write');
  return { change, mode, findings: r.noEffect.includes(change.id) ? [miFinding('MI-014', p.path, change.id, { change: change.id })] : [], written: true };
}

/** Remove an operation from the pending migration (it is a working document until applied). */
export function removeOperation(ws: Workspace, id: string, o: { path?: string } = {}): Migration {
  const p = readPending(ws, o.path);
  if (!p) throw new Error('no pending migration');
  const m = { ...p.migration, changes: p.migration.changes.filter((c) => c.id !== id) };
  ws.writeAll(new Map([[p.path, serializeMigration(m)]]), 'migrate write');
  return m;
}

/** CLI command name → operation (`add-field` → `addField`). */
export function opOfCommand(cmd: string): string { return cmd.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()); }

const POSITIONAL: Record<string, string[]> = {
  addField: ['entity', 'field'], removeField: ['entity', 'field'], renameField: ['entity', 'from', 'to'], changeField: ['entity', 'field'],
  tightenField: ['entity', 'field'], loosenField: ['entity', 'field'], deprecateField: ['entity', 'field'], setFieldDoc: ['entity', 'field', 'description'],
  exposeField: ['view', 'field'], excludeField: ['view', 'field'], requireField: ['view', 'field'], unrequireField: ['view', 'field'], tightenInView: ['view', 'field'],
  createEntity: ['entity'], renameEntity: ['from', 'to'], deleteEntity: ['entity'], forkEntity: ['entity', 'to'], createView: ['view'], deleteView: ['view'],
  embedView: ['view', 'property', 'target'], addRelation: ['entity', 'field', 'to'], removeRelation: ['entity', 'field'],
  createEndpoint: ['route'], changeEndpoint: ['endpoint'], deprecateEndpoint: ['endpoint'], versionEndpoint: ['endpoint'], removeEndpoint: ['endpoint'], moveEndpoint: ['endpoint', 'to'],
  addEnumValue: ['enum', 'value'], removeEnumValue: ['enum', 'value'], setExample: ['entity', 'record'], removeExample: ['entity', 'record'],
};

/**
 * Parse a writer command line: `add-field CoreSymbol description --schema '{type: string, maxLength: 512}'`.
 * Flag values are YAML; positional arguments are strings.
 */
export function parseWriterArgs(cmd: string, argv: string[]): { op: string; args: Record<string, unknown> } {
  const op = opOfCommand(cmd);
  const names = POSITIONAL[op] ?? [];
  const args: Record<string, unknown> = {};
  let pos = 0;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const k = a.slice(2).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) { args[k] = true; continue; }
      i++;
      const parsed = parseYamlText(v);
      args[k] = k === 'in' && typeof parsed === 'string' ? parsed.split(',') : parsed;
    } else {
      const k = names[pos++];
      if (!k) throw new Error(`unexpected argument ${a}`);
      args[k] = a;
    }
  }
  return { op, args };
}

/** `aspec migrate <command> …` */
export async function runWriter(ws: Workspace, cmd: string, argv: string[], o: { path?: string; base?: TreeState } = {}): Promise<WriteResult> {
  const { op, args } = parseWriterArgs(cmd, argv);
  if (!opDef(op)) throw new Error(`unknown operation command ${cmd}`);
  return addOperation(ws, op, args, o);
}

/** `aspec migrate show <element>`: the element as it is in the preview. */
export async function migrateShow(ws: Workspace, element: string, o: { path?: string; base?: TreeState } = {}): Promise<unknown> {
  const p = readPending(ws, o.path);
  const base = o.base ?? await loadState(ws);
  const s = p ? (await compile(base, p.migration.changes.filter((c) => !c.conflict))).state : base;
  const v = showElement(s, element);
  return isPlainObject(v) || Array.isArray(v) ? clone(v) : v;
}
