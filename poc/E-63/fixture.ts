/**
 * Shared fixtures for the migration experiments (E-63 to E-72, track G).
 */
import { entityTreeFiles } from '../../test/harness/entityTree.ts';
import { MemWorkspace, initMigrations, serializeMigration, PENDING_DIR, loadState, lastSeq, type Workspace } from '../../src/migrate/index.ts';
import type { Change, Migration } from '../../src/migrate/types.ts';

/** A workspace with the entity tree (H: test/harness/entityTree.ts) and a baseline. */
export async function entityWs(opts: { embed?: boolean } = {}): Promise<MemWorkspace> {
  const ws = new MemWorkspace(entityTreeFiles());
  await initMigrations(ws, { embed: opts.embed ?? true });
  return ws;
}

let n = 0;
/** Build a migration (changes as `[id, op, args]` or Change objects). */
export function mig(ticket: string, title: string, changes: (Change | [string, string, Record<string, unknown>])[], base = '000001'): Migration {
  return {
    migration: `${ticket}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
    ticket, title, base,
    changes: changes.map((c) => Array.isArray(c) ? { id: c[0], op: c[1], args: c[2] } : c),
  };
}

/** Write a migration as the pending file; returns its path. */
export function putPending(ws: Workspace, m: Migration): string {
  const p = `${PENDING_DIR}/${m.migration}.yaml`;
  ws.writeAll(new Map([[p, serializeMigration(m)]]));
  n++;
  return p;
}

/** Pending migration on the current head. */
export function pendingOnHead(ws: Workspace, ticket: string, title: string, changes: (Change | [string, string, Record<string, unknown>])[]): { path: string; m: Migration } {
  const m = mig(ticket, title, changes, lastSeq(ws));
  return { path: putPending(ws, m), m };
}

export { loadState };

/** Ticket mix used across experiments (the H6 task phrasing of EMD POC tasks E-45, as migrations). */
export const H6_TASKS: { id: string; task: string; changes: [string, string, Record<string, unknown>][] }[] = [
  { id: 'T1', task: 'make volumeDigits max 10 for creating symbols (override)', changes: [['c1', 'tightenInView', { view: 'CoreSymbol/create', field: 'volumeDigits', set: { maximum: 10 } }]] },
  { id: 'T2', task: 'symbol names may be 128 characters (entity change)', changes: [['c1', 'loosenField', { entity: 'CoreSymbol', field: 'name', set: { maxLength: 128 } }]] },
  { id: 'T3', task: 'add description to symbols, show it on the detail page only', changes: [
    ['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string', maxLength: 512 }, in: ['CoreSymbol/read'] }],
    ['c2', 'setExample', { entity: 'CoreSymbol', record: 'eurusd', path: '/description', value: 'Euro vs US dollar' }],
  ] },
  { id: 'T4', task: 'return the schedule name in the symbol list', changes: [['c1', 'embedView', { view: 'CoreSymbol/summary', property: 'schedule', target: 'Schedule/summary' }]] },
  { id: 'T5', task: 'add endpoint to clone a symbol', changes: [['c1', 'createEndpoint', { route: 'POST /api/v1/core/symbols/{symbol_id}/clone', operationId: 'postApiV1CoreSymbolClone', operation: {
    summary: 'Clone a core symbol', tags: ['symbols'], parameters: [{ name: 'symbol_id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
    responses: { '201': { description: 'Cloned', content: { 'application/json': { schema: { $view: 'CoreSymbol/read' } } } }, '404': { description: 'Not found', content: { 'application/json': { schema: { $shared: 'errors/CpError' } } } } },
  } }]] },
  { id: 'T6', task: 'remove symbolGroup from the API (breaking: v2 view excludes it)', changes: [
    ['c1', 'versionEndpoint', { endpoint: 'GET /api/v1/core/symbols/{symbol_id}' }],
    ['c2', 'createView', { view: 'CoreSymbol/v2/read', schema: { allOf: [{ $entity: 'CoreSymbol' }, { required: ['id', 'name'], properties: { symbolGroup: false } }] } }],
    ['c3', 'changeEndpoint', { endpoint: 'GET /api/v2/core/symbols/{symbol_id}', ops: [{ changeResponse: { status: '200', response: { description: 'Symbol', content: { 'application/json': { schema: { $view: 'CoreSymbol/v2/read' } } } } } }] }],
  ] },
  { id: 'T7', task: 'fix the id minimum in the LP create request (documentation of a difference)', changes: [['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: 'Display name of the liquidity provider' }]] },
  { id: 'T8', task: 'add a limit maximum of 100 to the LP symbol list', changes: [['c1', 'changeEndpoint', { endpoint: 'GET /api/v1/lps/{lp_id}/symbols', ops: [{ addParameter: { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } } }] }]] },
];
