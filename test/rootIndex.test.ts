/** Root index (decision 55): `openapi.yaml` lists every operation as a per-method $ref in the paths layout. */
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { MemoryStore } from '../src/store/store.ts';
import { splitPlanner, runSplitGate } from '../src/split/split.ts';
import { loadTree } from '../src/layout/tree.ts';
import { runCheck, defaultRegistry } from '../src/lint/check.ts';
import { buildTxnPlan } from '../src/txn/plan.ts';
import { actualRootIndex } from '../src/layout/rootIndex.ts';
import { assemble } from '../src/assemble/assemble.ts';
import { toValue, parseYaml } from '../src/yaml/parse.ts';

const ok = { '200': { description: 'OK', content: { 'application/json': { schema: { type: 'string' } } } } };
const contract = {
  openapi: '3.1.0',
  info: { title: 'Pets', version: '1.0.0' },
  paths: {
    '/api/v1/pets': { get: { operationId: 'listPets', responses: ok }, post: { operationId: 'createPet', responses: ok } },
    '/api/v1/pets/{petId}': { get: { operationId: 'getPet', parameters: [{ name: 'petId', in: 'path', required: true, schema: { type: 'string' } }], responses: ok } },
  },
  webhooks: { petAdded: { post: { operationId: 'petAdded', responses: ok } } },
};
const layout = { root: '.', style: 'paths', pathsDir: 'api', stripPathPrefix: '/api' };

async function split(extra: Record<string, unknown> = {}) {
  const r = await splitPlanner({ store: new MemoryStore({ 'in/openapi.yaml': stringify(contract) }), entry: 'in/openapi.yaml' }, { asOf: '2026-09-30', manifest: { name: 'pets', layout: { ...layout, ...extra } } as never });
  expect(r.stopped).toBeUndefined();
  return r;
}
const treeOf = (files: Map<string, string>) => loadTree(new MemoryStore(Object.fromEntries(files)));

describe('root index', () => {
  it('split writes a per-method $ref for every operation and webhook, and the round-trip gate passes', async () => {
    const r = await split();
    const root = toValue(parseYaml(r.files.get('openapi.yaml')!)) as Record<string, unknown>;
    expect(actualRootIndex(root)).toEqual({
      paths: {
        '/api/v1/pets': { get: { $ref: './api/v1/pets/listPets.yaml' }, post: { $ref: './api/v1/pets/createPet.yaml' } },
        '/api/v1/pets/{petId}': { get: { $ref: './api/v1/pets/getPet.yaml' } },
      },
      webhooks: { petAdded: { post: { $ref: expect.stringMatching(/^\.\/api\/_webhooks\/petAdded\/petAdded\.yaml$/) } } },
    });
    for (const p of ['./api/v1/pets/listPets.yaml', './api/v1/pets/getPet.yaml']) expect(r.files.has(p.slice(2))).toBe(true);
    expect((await runSplitGate(r))?.ok).toBe(true);
  });

  it('assembly ignores the index: operations come from the operation files', async () => {
    const t = await treeOf((await split()).files);
    const doc = assemble(t).doc as { paths: Record<string, Record<string, { operationId?: string; $ref?: string }>> };
    expect(doc.paths['/api/v1/pets']!.get!.operationId).toBe('listPets');
    expect(doc.paths['/api/v1/pets']!.get!.$ref).toBeUndefined();
  });

  it('check is clean, then TR-016 reports drift and its safe fix restores the index', async () => {
    const files = (await split()).files;
    expect((await runCheck(await treeOf(files), { engine: 'none' })).findings.filter((f) => f.rule === 'TR-016')).toEqual([]);
    const drifted = new Map(files);
    drifted.set('openapi.yaml', files.get('openapi.yaml')!.replace(/  \/api\/v1\/pets\/\{petId\}:\n    get:\n      \$ref: [^\n]*\n/, ''));
    const t = await treeOf(drifted);
    const f = (await runCheck(t, { engine: 'none' })).findings.filter((x) => x.rule === 'TR-016');
    expect(f.map((x) => [x.level, x.actual, x.expected])).toEqual([['N', 3, 4]]);
    const rule = defaultRegistry().all().find((x) => x.id === 'TR-016')!;
    const [plan] = rule.fix!.plan({ tree: t } as never, f);
    expect(plan!.edits).toEqual([{ kind: 'write', file: 'openapi.yaml', content: files.get('openapi.yaml') }]);
  });

  it('a transaction that deletes an operation file also drops its index entry', async () => {
    const files = (await split()).files;
    const store = new MemoryStore(Object.fromEntries(files));
    const t = await loadTree(store);
    const plan = await buildTxnPlan(t, store, [{ resolves: [], action: 'delete', planned: [], edits: [{ kind: 'delete', file: 'api/v1/pets/getPet.yaml' }] }], 'none');
    const root = toValue(parseYaml(plan.writes.get('openapi.yaml')!)) as Record<string, unknown>;
    expect(Object.keys(actualRootIndex(root).paths!)).toEqual(['/api/v1/pets']);
    expect(plan.ops.at(-1)!.files.map((x) => x.path)).toEqual(['openapi.yaml']);
  });

  it('layout.rootIndex: false keeps openapi.yaml without paths', async () => {
    const r = await split({ rootIndex: false });
    expect(actualRootIndex(toValue(parseYaml(r.files.get('openapi.yaml')!)))).toEqual({});
    expect(r.files.get('aspec.yaml')).toMatch(/rootIndex: false/);
  });
});
