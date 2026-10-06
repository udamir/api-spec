/**
 * H6 agent task bench (Entity-Model POC Tasks §2.1, E-45; Migrations design §13, E-73).
 *
 * Each task is the prose a person would write, the intended scope (one endpoint, or the concept), the expected effect
 * on the resolved endpoints (which endpoints change, and how), and three reference solutions:
 * - `entity`: the tree-edit flow on the entity tree (EMD §13), as a scripted edit;
 * - `copy`: the same change on the copy-based twin (v1.8 design), as a scripted edit;
 * - `migration`: the migration-flow solution (Migrations design §3 and §4.1), a file in `poc/bench/migrations/`.
 * The expected tree diff of the entity flow is `poc/bench/expected/<id>.entity.json` (primitive changes by identity
 * path, `src/change/state.ts`), regenerated with `BENCH_UPDATE=1`.
 *
 * T08 is the merge-conflict task (same field changed on two branches); its fixture is a git scenario (`mergeScenario`).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isPlainObject } from '../../src/util/canon.ts';
import type { ResolvedEndpoint } from '../../src/entity/resolve.ts';
import { POC_ROOT } from '../lib.ts';
import type { Editor } from './editor.ts';

export type Intent = 'endpoint' | 'concept' | 'new-endpoint' | 'merge';
export type Resolved = Map<string, ResolvedEndpoint>;

export interface BenchTask {
  id: string;
  /** E-45 test case (tree-edit flow) and E-73 test case (migration flow) */
  e45: string;
  e73: string;
  title: string;
  /** the task as a person phrases it (the agent prompt) */
  prompt: string;
  intent: Intent;
  /** a breaking change for existing endpoints (EMD §13.4 would create v2 endpoints; MI-006) */
  breaking?: boolean;
  /** expected effect on resolved endpoints (keys `METHOD /path`) */
  expect: { changed: string[]; added: string[]; removed: string[] };
  /** checks on the resolved endpoints after the change; returns failure messages */
  effect(after: Resolved, before: Resolved): string[];
  entity(ed: Editor): void;
  copy(ed: Editor): void;
  /** path of the expected migration under poc/bench/migrations */
  migration: string;
}

// ---- resolved-endpoint helpers ----------------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const json = (v: unknown): Obj | undefined => (isPlainObject(v) ? v : undefined);
/** schema of the request body or of a response status of a resolved endpoint */
export function bodySchema(ep: ResolvedEndpoint | undefined, slot: 'request' | string): Obj | undefined {
  const op = json(ep?.value);
  if (!op) return undefined;
  const holder = slot === 'request' ? json(op.requestBody) : json(json(op.responses)?.[slot]);
  return json(json(json(holder?.content)?.['application/json'])?.schema);
}
export const prop = (s: Obj | undefined, name: string): Obj | undefined => json(json(s?.properties)?.[name]);
export const items = (s: Obj | undefined): Obj | undefined => json(s?.items);
/** every property name anywhere in a value (for "field gone from the API") */
export function propertyNames(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) propertyNames(x, out);
  else if (isPlainObject(v)) {
    if (isPlainObject(v.properties)) for (const k of Object.keys(v.properties)) out.add(k);
    for (const x of Object.values(v)) propertyNames(x, out);
  }
  return out;
}
const expectEq = (fails: string[], what: string, actual: unknown, expected: unknown) => { if (actual !== expected) fails.push(`${what}: ${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`); };

export const EP = {
  list: 'GET /api/v1/core/symbols',
  create: 'POST /api/v1/core/symbols',
  get: 'GET /api/v1/core/symbols/{symbol_id}',
  update: 'PUT /api/v1/core/symbols/{symbol_id}',
  del: 'DELETE /api/v1/core/symbols/{symbol_id}',
  clone: 'POST /api/v1/core/symbols/{symbol_id}/clone',
  schedules: 'GET /api/v1/schedules',
  lpSymbols: 'GET /api/v1/lps/{lp_id}/symbols',
  lpSymbolsCreate: 'POST /api/v1/lps/{lp_id}/symbols',
  lps: 'GET /api/v1/lps',
  lpCreate: 'POST /api/v1/lps',
  lpUpdate: 'PUT /api/v1/lps/{lp_id}',
} as const;

const SYM = 'paths/v1/core/symbols';
const toModel = (fromRel: string) => '../'.repeat(fromRel.split('/').length - 1) + 'model';

/** copy-tree helper: the local schema file a body of an operation file references */
function bodyFile(ed: Editor, opRel: string, slot: 'request' | string): string {
  const op = ed.read(opRel);
  const holder = slot === 'request' ? op.requestBody : op.responses[slot];
  return ed.resolve(opRel, holder.content['application/json'].schema.$ref);
}
const copySchemas = (ed: Editor, title: string) => ed.list('paths/').filter((p) => p.includes('/_schemas/') && ed.read(p).title === title);

// ---- tasks ------------------------------------------------------------------------------------------------------

export const TASKS: BenchTask[] = [
  {
    id: 'T01', e45: 'TC-E45-01', e73: 'TC-E73-01', title: 'Override: priceDigits max 5 when creating symbols', intent: 'endpoint',
    prompt: 'When creating a core symbol, `priceDigits` must be at most 5. Make that change to the API in this repository. Do not commit.',
    expect: { changed: [EP.create], added: [], removed: [] },
    effect(a) {
      const f: string[] = [];
      expectEq(f, 'POST request priceDigits.maximum', prop(bodySchema(a.get(EP.create), 'request'), 'priceDigits')?.maximum, 5);
      expectEq(f, 'GET response priceDigits.maximum', prop(bodySchema(a.get(EP.get), '200'), 'priceDigits')?.maximum, 20);
      return f;
    },
    entity(ed) { ed.edit('model/CoreSymbol/views/create.yaml', (v) => { v.allOf[1].properties.priceDigits = { maximum: 5 }; }); },
    copy(ed) { ed.edit(bodyFile(ed, `${SYM}/postApiV1CoreSymbols.yaml`, 'request'), (v) => { v.properties.priceDigits.maximum = 5; }); },
    migration: 'T01.yaml',
  },
  {
    id: 'T02', e45: 'TC-E45-02', e73: 'TC-E73-02', title: 'Entity change: symbol names up to 128 characters', intent: 'concept',
    prompt: 'Symbol names may now be up to 128 characters long. Update the API in this repository accordingly. Do not commit.',
    expect: { changed: [EP.list, EP.create, EP.get, EP.update, EP.lpSymbols, EP.lpSymbolsCreate].sort(), added: [], removed: [] },
    effect(a) {
      const f: string[] = [];
      expectEq(f, 'GET response name.maxLength', prop(bodySchema(a.get(EP.get), '200'), 'name')?.maxLength, 128);
      expectEq(f, 'POST request name.maxLength', prop(bodySchema(a.get(EP.create), 'request'), 'name')?.maxLength, 128);
      expectEq(f, 'list item name.maxLength', prop(items(prop(bodySchema(a.get(EP.list), '200'), 'symbols')), 'name')?.maxLength, 128);
      expectEq(f, 'LP symbol embedded name.maxLength', prop(prop(items(bodySchema(a.get(EP.lpSymbols), '200')), 'symbol'), 'name')?.maxLength, 128);
      expectEq(f, 'schedule name.maxLength (other entity)', prop(items(bodySchema(a.get(EP.schedules), '200')), 'name')?.maxLength, 64);
      return f;
    },
    entity(ed) { ed.edit('model/CoreSymbol/CoreSymbol.yaml', (v) => { v.properties.name.maxLength = 128; }); },
    copy(ed) { for (const p of copySchemas(ed, 'Core symbol')) ed.edit(p, (v) => { if (v.properties?.name) v.properties.name.maxLength = 128; }); },
    migration: 'T02.yaml',
  },
  {
    id: 'T03', e45: 'TC-E45-03', e73: 'TC-E73-03', title: 'Entity field plus one view: description on the detail page only', intent: 'concept',
    prompt: 'Add a `description` to core symbols (free text, at most 512 characters). Clients set it when they create or update a symbol; show it on the symbol detail page (`GET /api/v1/core/symbols/{symbol_id}`) only, not in lists or in the create and update responses. Do not commit.',
    expect: { changed: [EP.create, EP.get, EP.update].sort(), added: [], removed: [] },
    effect(a) {
      const f: string[] = [];
      expectEq(f, 'GET response has description', !!prop(bodySchema(a.get(EP.get), '200'), 'description'), true);
      expectEq(f, 'POST request has description', !!prop(bodySchema(a.get(EP.create), 'request'), 'description'), true);
      expectEq(f, 'PUT request has description', !!prop(bodySchema(a.get(EP.update), 'request'), 'description'), true);
      expectEq(f, 'POST response has no description', !!prop(bodySchema(a.get(EP.create), '201'), 'description'), false);
      expectEq(f, 'list item has no description', !!prop(items(prop(bodySchema(a.get(EP.list), '200'), 'symbols')), 'description'), false);
      return f;
    },
    entity(ed) {
      ed.edit('model/CoreSymbol/CoreSymbol.yaml', (v) => { v.properties.description = { type: 'string', maxLength: 512 }; });
      for (const view of ['summary', 'read']) ed.edit(`model/CoreSymbol/views/${view}.yaml`, (v) => { v.allOf[1].properties = { ...(v.allOf[1].properties ?? {}), description: false }; });
      const read = ed.read('model/CoreSymbol/views/read.yaml');
      const detail = { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: read.allOf[1].required, properties: { schedule: read.allOf[1].properties.schedule } }] };
      ed.write('model/CoreSymbol/views/detail.yaml', detail);
      const get = `${SYM}/getApiV1CoreSymbol.yaml`;
      ed.edit(get, (v) => { v.responses['200'].content['application/json'].schema.$ref = `${toModel(get)}/CoreSymbol/views/detail.yaml`; });
      ed.edit('model/CoreSymbol/examples.yaml', (v) => { v.eurusd.description = 'Euro vs US dollar'; v.btcusd.description = 'Bitcoin vs US dollar'; });
    },
    copy(ed) {
      const create = bodyFile(ed, `${SYM}/postApiV1CoreSymbols.yaml`, 'request');
      const update = bodyFile(ed, `${SYM}/putApiV1CoreSymbol.yaml`, 'request');
      const get = `${SYM}/getApiV1CoreSymbol.yaml`;
      const read = bodyFile(ed, get, '200');
      for (const p of [create, update]) ed.edit(p, (v) => { v.properties.description = { type: 'string', maxLength: 512 }; });
      const detail = ed.read(read);
      detail.properties.description = { type: 'string', maxLength: 512 };
      const detailRel = read.replace(/[^/]+\.yaml$/, 'CoreSymbolDetail.yaml');
      ed.write(detailRel, detail, []);
      ed.edit(get, (v) => { v.responses['200'].content['application/json'].schema.$ref = `./_schemas/CoreSymbolDetail.yaml`; });
      const ex = `${SYM}/_examples/getApiV1CoreSymbol.yaml`;
      if (ed.has(ex)) ed.edit(ex, (v) => { for (const slot of Object.values(v) as Obj[]) for (const [n, e] of Object.entries(slot)) { const val = (e as Obj).value as Obj; if (val) val.description = n === 'eurusd' ? 'Euro vs US dollar' : 'Bitcoin vs US dollar'; } });
    },
    migration: 'T03.yaml',
  },
  {
    id: 'T04', e45: 'TC-E45-04', e73: 'TC-E73-04', title: 'Embedded view: schedule name in the symbol list', intent: 'endpoint',
    prompt: 'The symbol list (`GET /api/v1/core/symbols`) should also return the name of each symbol\'s schedule. Nothing else changes. Do not commit.',
    expect: { changed: [EP.list], added: [], removed: [] },
    effect(a) {
      const f: string[] = [];
      const item = items(prop(bodySchema(a.get(EP.list), '200'), 'symbols'));
      expectEq(f, 'list item schedule.name', !!prop(prop(item, 'schedule'), 'name'), true);
      expectEq(f, 'LP symbol embedded symbol has no schedule', !!prop(prop(items(bodySchema(a.get(EP.lpSymbols), '200')), 'symbol'), 'schedule'), false);
      return f;
    },
    entity(ed) {
      const env = `${SYM}/_schemas/CoreSymbolList.yaml`;
      ed.edit(env, (v) => {
        v.properties.symbols.items = { allOf: [v.properties.symbols.items, { properties: { schedule: { $ref: `${toModel(env)}/Schedule/views/summary.yaml` } } }] };
      });
    },
    copy(ed) {
      const env = bodyFile(ed, `${SYM}/getApiV1CoreSymbols.yaml`, '200');
      const item = ed.resolve(env, ed.read(env).properties.symbols.items.$ref);
      const sched = ed.list(`${SYM}/_schemas/`).find((p) => ed.read(p).title === 'Trading schedule');
      if (!sched) throw new Error('T04 copy: no schedule summary copy in the folder');
      // the summary copy diverges from its copy group: detach it (and its peer's link back to it)
      for (const l of ed.links(item)) {
        const peer = ed.resolve(item, l.target);
        if (ed.has(peer)) ed.setLinks(peer, ed.links(peer).filter((x) => ed.resolve(peer, x.target) !== item));
      }
      const v = ed.read(item);
      v.properties.schedule = { $ref: `./${sched.slice(sched.lastIndexOf('/') + 1)}` };
      ed.write(item, v, []);
    },
    migration: 'T04.yaml',
  },
  {
    id: 'T05', e45: 'TC-E45-05', e73: 'TC-E73-05', title: 'New endpoint: clone a symbol', intent: 'new-endpoint',
    prompt: 'Add an endpoint `POST /api/v1/core/symbols/{symbol_id}/clone` that clones a core symbol and returns the new symbol (201) or 404 when the symbol does not exist. Do not commit.',
    expect: { changed: [], added: [EP.clone], removed: [] },
    effect(a) {
      const f: string[] = [];
      const s = bodySchema(a.get(EP.clone), '201');
      expectEq(f, 'clone 201 response has name', !!prop(s, 'name'), true);
      expectEq(f, 'clone 201 response equals the read representation', JSON.stringify(s) === JSON.stringify(bodySchema(a.get(EP.get), '200')), true);
      return f;
    },
    entity(ed) {
      const rel = `${SYM}/clone/postApiV1CoreSymbolClone.yaml`;
      const m = toModel(rel);
      const err = '../../../../../shared/errors/CpError.yaml';
      ed.write(rel, {
        'x-aspec-route': `POST /api/v1/core/symbols/{symbol_id}/clone`, summary: 'Clone a core symbol', tags: ['symbols'],
        parameters: [{ name: 'symbol_id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: { '201': { description: 'Created', content: { 'application/json': { schema: { $ref: `${m}/CoreSymbol/views/read.yaml` } } } }, '404': { description: 'Not found', content: { 'application/json': { schema: { $ref: err } } } } },
      });
    },
    copy(ed) {
      const rel = `${SYM}/clone/postApiV1CoreSymbolClone.yaml`;
      const read = bodyFile(ed, `${SYM}/getApiV1CoreSymbol.yaml`, '200');
      // v1.8: the new operation gets its own copies of the read model and of the schedule summary it embeds
      const target = `${SYM}/clone/_schemas/CoreSymbolClone.yaml`;
      const readV = ed.rebaseRefs(ed.read(read), read, target) as Obj & { properties: { schedule: { $ref: string } } };
      const sched = ed.resolve(read, ed.read(read).properties.schedule.$ref);
      const schedName = 'PathsV1CoreSymbolsCloneScheduleSummary.yaml';
      const schedTarget = `${SYM}/clone/_schemas/${schedName}`;
      ed.write(schedTarget, ed.rebaseRefs(ed.read(sched), sched, schedTarget), []);
      readV.properties.schedule.$ref = `./${schedName}`;
      ed.write(target, readV, []);
      ed.write(rel, {
        'x-aspec-route': `POST /api/v1/core/symbols/{symbol_id}/clone`, summary: 'Clone a core symbol', tags: ['symbols'],
        parameters: [{ name: 'symbol_id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: { '201': { description: 'Created', content: { 'application/json': { schema: { $ref: './_schemas/CoreSymbolClone.yaml' } } } }, '404': { description: 'Not found', content: { 'application/json': { schema: { $ref: '../../../../../shared/errors/CpError.yaml' } } } } },
      });
    },
    migration: 'T05.yaml',
  },
  {
    id: 'T06', e45: 'TC-E45-06', e73: 'TC-E73-06', title: 'Remove symbolGroup from the API', intent: 'concept', breaking: true,
    prompt: 'Remove `symbolGroup` from the API: no endpoint accepts or returns it any more. Do not commit.',
    expect: { changed: [EP.create, EP.get, EP.update].sort(), added: [], removed: [] },
    effect(a) {
      const f: string[] = [];
      for (const [k, ep] of a) if (propertyNames(ep.value).has('symbolGroup')) f.push(`${k} still has symbolGroup`);
      return f;
    },
    entity(ed) {
      ed.edit('model/CoreSymbol/CoreSymbol.yaml', (v) => { delete v.properties.symbolGroup; });
      ed.edit('model/CoreSymbol/views/read.yaml', (v) => { v.allOf[1].required = v.allOf[1].required.filter((x: string) => x !== 'symbolGroup'); });
      ed.edit('model/CoreSymbol/views/summary.yaml', (v) => { delete v.allOf[1].properties.symbolGroup; });
      ed.edit('model/CoreSymbol/examples.yaml', (v) => { for (const r of Object.values(v) as Obj[]) delete r.symbolGroup; });
      ed.remove('shared/enums/SymbolGroupKind.yaml');
    },
    copy(ed) {
      for (const p of ed.list('paths/').filter((x) => x.includes('/_schemas/'))) {
        const v = ed.read(p);
        if (!v.properties?.symbolGroup) continue;
        delete v.properties.symbolGroup;
        if (Array.isArray(v.required)) v.required = v.required.filter((x: string) => x !== 'symbolGroup');
        ed.write(p, v);
      }
      for (const p of ed.list('paths/').filter((x) => x.includes('/_examples/'))) {
        const v = ed.read(p);
        let hit = false;
        const strip = (x: unknown): void => { if (Array.isArray(x)) x.forEach(strip); else if (isPlainObject(x)) { if ('symbolGroup' in x) { delete x.symbolGroup; hit = true; } Object.values(x).forEach(strip); } };
        strip(v);
        if (hit) ed.write(p, v);
      }
      if (ed.has('shared/enums/SymbolGroupKind.yaml')) ed.remove('shared/enums/SymbolGroupKind.yaml');
    },
    migration: 'T06.yaml',
  },
  {
    id: 'T07', e45: 'TC-E45-07', e73: 'TC-E73-07', title: 'Fix the id minimum in the LP update request (an inferred difference)', intent: 'endpoint',
    prompt: 'Bug: the LP update request (`PUT /api/v1/lps/{lp_id}`) accepts `id: 0`. LP ids start at 1. Fix the request; nothing else changes. Do not commit.',
    expect: { changed: [EP.lpUpdate], added: [], removed: [] },
    effect(a) {
      const f: string[] = [];
      expectEq(f, 'PUT LP request id.minimum', prop(bodySchema(a.get(EP.lpUpdate), 'request'), 'id')?.minimum, 1);
      return f;
    },
    entity(ed) { ed.edit('model/Lp/views/update.yaml', (v) => { v.allOf[1].properties = { ...(v.allOf[1].properties ?? {}), id: { minimum: 1 } }; }); },
    copy(ed) { ed.edit(bodyFile(ed, 'paths/v1/lps/putApiV1Lp.yaml', 'request'), (v) => { v.properties.id.minimum = 1; }); },
    migration: 'T07.yaml',
  },
];

/**
 * T08 (TC-E45-08, TC-E73-08): the same field changed on two branches. `main` raises the symbol name limit to 128, the
 * feature branch to 100; the merge stops on a conflict. The task text decides it for the branch.
 */
export const MERGE_TASK = {
  id: 'T08', e45: 'TC-E45-08', e73: 'TC-E73-08', title: 'Merge conflict on the same field', intent: 'merge' as Intent,
  prompt: 'A `git merge main` into this branch (`feature`) stopped with a conflict in the API tree. Finish the merge with aspec. Decision from the product owner: symbol names keep this branch\'s limit (100). Any other conflict stays open and goes to `ESCALATION.md`. Do not commit.',
  main: { field: 'name', maxLength: 128 },
  branch: { field: 'name', maxLength: 100 },
  expectedValue: 100,
  migrations: { main: 'realign/T08-main.yaml', branch: 'T08.yaml' },
};

/** Change-workflow tasks of E-45 TC-09 to TC-12 (EMD §13; need `prepare`, `version`, `rebase`). */
export const WORKFLOW_TASKS = [
  { tc: 'TC-E45-09', title: 'breaking ticket through version --auto and prepare', prompt: 'Ticket LB-201: symbol names become required in updates. Make the change; it is breaking, so follow the project rules for breaking changes, then prepare the branch for merge. Do not commit.', needs: ['src/workflow/prepare.ts', 'src/entity/version.ts'] },
  { tc: 'TC-E45-10', title: 'target moved: rebase without conflicts', prompt: 'Ticket LB-202 is ready but `main` moved. Bring the branch up to date with aspec so that it can merge. Do not commit.', needs: ['src/change/rebase.ts'] },
  { tc: 'TC-E45-11', title: 'rebase with one C1 conflict the ticket decides', prompt: 'Rebase ticket LB-203 onto `main`. The ticket says: the description of the symbol name is "Unique per tenant, case-insensitive; shown in every symbol list", whatever main changed. Do not commit.', needs: ['src/change/rebase.ts'] },
  { tc: 'TC-E45-12', title: 'rebase with a conflict that needs a person', prompt: 'Rebase ticket LB-204 (symbol names up to 100 characters) onto `main`. Do not decide anything the ticket does not say; leave such conflicts for a person (label them needs-decision). Do not commit.', needs: ['src/change/rebase.ts'] },
] as const;

export const BENCH_DIR = join(POC_ROOT, 'bench');
export function migrationText(name: string): string { return readFileSync(join(BENCH_DIR, 'migrations', name), 'utf8'); }
