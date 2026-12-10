import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { initOptions } from '../support/initOptions.ts';
import { tempDir } from '../support/tempDir.ts';
import { FIXTURES, ordersFiles } from '../support/tree.ts';
import { assemble } from '../../src/assemble/index.ts';
import { buildGraph, directionFindings, fileCycles } from '../../src/graph/index.ts';
import { loadTree } from '../../src/layout/index.ts';
import { FsStore } from '../../src/store/index.ts';
import { isJsonObject, type JsonObject } from '../../src/util/index.ts';
import { runInit } from '../../src/init/index.ts';

const DATA = new URL('../fixtures/cbridge/cBridge-client.openapi.yaml', import.meta.url);

async function listFiles(root: string, dir = root): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = join(dir, entry.name);
      return entry.isDirectory() ? listFiles(root, path) : [relative(root, path).split('\\').join('/')];
    }),
  );
  return nested.flat().sort();
}

const options = initOptions;

async function withInput(fixture: string, target: string): Promise<string> {
  const dir = (await tempDir()).path;
  await mkdir(join(dir, target, '..'), { recursive: true });
  await cp(join(FIXTURES, fixture), join(dir, target), { recursive: true });
  return dir;
}

function data(result: { readonly data: JsonObject }, key: string): JsonObject {
  const value = result.data[key];
  if (!isJsonObject(value)) throw new Error(`no ${key}`);
  return value;
}

describe('init on the orders example', () => {
  for (const mode of ['shared', 'isolated'] as const) {
    it(`writes exactly the ${mode} fixture tree`, async () => {
      const dir = await withInput('orders/source.openapi.yaml', 'contracts/orders.yaml');
      const result = await runInit(options(dir, { input: 'contracts/orders.yaml', name: 'orders', mode }));
      expect(result.findings.filter((finding) => finding.level === 'E')).toEqual([]);
      expect(result.data['status']).toBe('committed');
      const expected = ordersFiles(mode);
      const written = (await listFiles(dir)).filter((path) => !path.startsWith('contracts/') && path !== '.gitignore');
      expect(written).toEqual(Object.keys(expected).sort());
      for (const path of written) expect(await readFile(join(dir, path), 'utf8'), path).toBe(expected[path]);
      expect(await readFile(join(dir, '.gitignore'), 'utf8')).toBe('dist/\n.aspec/\n');
      expect(result.findings.filter((finding) => finding.rule === 'IT-005')).toHaveLength(8);
    });
  }

  it('dry-run plans the same files, writes nothing and reports the placement', async () => {
    const dir = await withInput('orders/source.openapi.yaml', 'orders.yaml');
    const result = await runInit(options(dir, { input: 'orders.yaml', mode: 'shared', dryRun: true }));
    expect(result.data['status']).toBe('planned');
    expect(await listFiles(dir)).toEqual(['orders.yaml']);
    expect(result.plan.map((item) => item.path)).toContain('schemas/Order.yaml');
    expect(data(result, 'statistics')).toMatchObject({ endpoints: 3, modelFiles: 5, renames: 0, maxReach: 3 });
    expect(data(result, 'gate')).toEqual({ equal: true, differences: 0 });
  });

  it('counts isolated copies as bundle renames (9 for the example)', async () => {
    const dir = await withInput('orders/source.openapi.yaml', 'orders.yaml');
    const result = await runInit(options(dir, { input: 'orders.yaml', dryRun: true }));
    expect(data(result, 'statistics')).toMatchObject({ renames: 9, largestCopyGroup: 3 });
  });

  it('refuses an existing tree with IT-006 and writes nothing', async () => {
    const dir = await withInput('orders/source.openapi.yaml', 'orders.yaml');
    await writeFile(join(dir, 'aspec.yaml'), 'format: 1\nname: x\n');
    const result = await runInit(options(dir, { input: 'orders.yaml' }));
    expect(result.findings.map((finding) => finding.rule)).toEqual(['IT-006']);
    expect(result.data).toEqual({ status: 'refused' });
  });

  it('tells an input at openapi.yaml in the root apart from an existing tree (IT-006 input-at-root)', async () => {
    const dir = await withInput('orders/source.openapi.yaml', 'openapi.yaml');
    const atRoot = await runInit(options(dir, { input: 'openapi.yaml' }));
    expect(atRoot.findings.map((finding) => `${finding.rule} ${finding.message.template}`)).toEqual([
      'IT-006 input-at-root',
    ]);
    await writeFile(join(dir, 'aspec.yaml'), 'format: 1\nname: x\n');
    const tree = await runInit(options(dir, { input: 'openapi.yaml' }));
    expect(tree.findings.map((finding) => finding.message.template)).toEqual(['exists']);
    const other = await withInput('orders/source.openapi.yaml', 'in/orders.yaml');
    await writeFile(join(other, 'openapi.yaml'), 'openapi: 3.1.0\n');
    const notInput = await runInit(options(other, { input: 'in/orders.yaml' }));
    expect(notInput.findings.map((finding) => finding.message.template)).toEqual(['exists']);
  });
});

describe('init on a 3.0.3 input', () => {
  it('converts with every C30 rule as typed planned changes and passes the gate', async () => {
    const dir = await withInput('init/orders30.yaml', 'orders30.yaml');
    const result = await runInit(options(dir, { input: 'orders30.yaml', mode: 'shared' }));
    expect(result.data['status']).toBe('committed');
    const summary = result.findings.find((finding) => finding.rule === 'IT-004');
    expect(summary?.actual).toMatchObject({ source: '3.0.3' });
    const byRule = isJsonObject(summary?.actual) ? summary.actual['byRule'] : undefined;
    const rules = Object.keys(isJsonObject(byRule) ? byRule : {}).sort();
    expect(rules).toEqual([
      'C30-01',
      'C30-02',
      'C30-03',
      'C30-04',
      'C30-05',
      'C30-06',
      'C30-07',
      'C30-08',
      'C30-09',
      'C30-10',
      'C30-12',
    ]);
    expect(
      result.findings
        .filter((finding) => finding.rule === 'RF-005')
        .map((finding) => finding.level)
        .sort(),
    ).toEqual(['I', 'W']);
    expect(await readFile(join(dir, 'aspec.yaml'), 'utf8')).toContain("sourceDialect: '3.0'");
    const order = await readFile(join(dir, 'schemas/Order.yaml'), 'utf8');
    expect(order).toContain(
      'note: Import of orders30.yaml (OpenAPI 3.0.3, mode shared), component Order; Customer inline (one user)',
    );
  });

  it('keeps validation siblings with --ref-siblings keep (RF-005 warning, no C30-12)', async () => {
    const dir = await withInput('init/orders30.yaml', 'orders30.yaml');
    const result = await runInit(options(dir, { input: 'orders30.yaml', refSiblings: 'keep', dryRun: true }));
    expect(result.data['status']).toBe('planned');
    const kept = result.findings.find((finding) => finding.message.template === 'validation-kept');
    expect(kept?.level).toBe('W');
  });

  it('refuses 3.0 input with --no-convert (IN-005)', async () => {
    const dir = await withInput('init/orders30.yaml', 'orders30.yaml');
    const result = await runInit(options(dir, { input: 'orders30.yaml', convert: false }));
    expect(result.findings.map((finding) => `${finding.rule} ${finding.message.template}`)).toEqual([
      'IN-005 no-convert',
    ]);
  });
});

describe('init on a multi-file input', () => {
  for (const mode of ['shared', 'isolated'] as const) {
    it(`bundles, promotes external $defs and passes the gate (${mode})`, async () => {
      const dir = await withInput('init/multi', 'contract');
      const result = await runInit(options(dir, { input: 'contract/openapi.yaml', mode }));
      expect(result.findings.filter((finding) => finding.level === 'E')).toEqual([]);
      expect(result.data['inputFiles']).toEqual([
        'contract/openapi.yaml',
        'contract/models/pet.yaml',
        'contract/common/responses.yaml',
        'contract/common/parameters.yaml',
        'contract/models/owner.yaml',
      ]);
      const planned = result.data['planned'];
      expect(planned).toContainEqual({
        type: 'promotion',
        name: 'PetTag',
        source: '/components/schemas/pet/$defs/Tag',
        location: { file: 'contract/models/pet.yaml', pointer: '/$defs/Tag' },
      });
      expect(await readFile(join(dir, 'examples/NotFound.yaml'), 'utf8')).toContain('message: no such pet');
      // the mutually recursive pet and owner schemas are a recursive group in schemas/: no RV-015 in init or check
      expect(result.findings.filter((finding) => finding.rule === 'RV-015')).toEqual([]);
      const tree = await loadTree(new FsStore(dir));
      const graph = buildGraph(tree);
      expect(fileCycles(tree, graph).length).toBeGreaterThan(0);
      expect(directionFindings(tree, graph)).toEqual([]);
      expect(assemble(tree).document['paths']).toBeDefined();
    });
  }
});

describe('init on the features fixture', () => {
  for (const mode of ['shared', 'isolated'] as const) {
    it(`handles recursion, discriminators, callbacks, links, webhooks and examples (${mode})`, async () => {
      const dir = await withInput('init/features.yaml', 'features.yaml');
      const result = await runInit(options(dir, { input: 'features.yaml', mode }));
      expect(result.findings.filter((finding) => finding.level === 'E')).toEqual([]);
      expect(result.data['status']).toBe('committed');
      const files = await listFiles(dir);
      expect(files).toContain('api/zoo/pets/_examples/getZooPets.yaml');
      expect(files).toContain('examples/ProblemResponse.yaml');
      expect(files).toContain('api/_webhooks/postAnimalBorn.yaml');
      const list = await readFile(join(dir, 'api/zoo/pets/getZooPets.yaml'), 'utf8');
      expect(list).toContain('operationId: getPet');
      expect(list).toContain('x-aspec-derived-from: ../../../types/TraceId.yaml#/v1.0');
      const add = await readFile(join(dir, 'api/zoo/pets/addPet.yaml'), 'utf8');
      expect(add).toContain('x-aspec-schema: AddPetRequest');
      expect(await readFile(join(dir, 'openapi.yaml'), 'utf8')).toContain('x-aspec-paths:');
    });
  }

  it('reports unused non-schema components (IT-001) unless --drop-unused', async () => {
    const dir = await withInput('init/features.yaml', 'features.yaml');
    const text = await readFile(join(dir, 'features.yaml'), 'utf8');
    await writeFile(
      join(dir, 'features.yaml'),
      text.replace('  parameters:\n    Page:', '  parameters:\n    Unused:\n      name: u\n      in: query\n    Page:'),
    );
    const refused = await runInit(options(dir, { input: 'features.yaml', dryRun: true }));
    expect(refused.findings.map((finding) => finding.rule)).toEqual(['IT-001']);
    expect(refused.findings[0]?.location.pointer).toBe('/components/parameters/Unused');
    const dropped = await runInit(options(dir, { input: 'features.yaml', dropUnused: true, dryRun: true }));
    expect(dropped.data['status']).toBe('planned');
    expect(dropped.data['planned']).toContainEqual({ type: 'removal', kind: 'parameters', component: 'Unused' });
  });

  it('never writes two paths that collide after ASCII case folding (TR-004)', async () => {
    const dir = (await tempDir()).path;
    const ok = {
      '200': { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Node' } } } },
    };
    const other = {
      '200': { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/node' } } } },
    };
    const schemas = {
      Node: { type: 'object', properties: { other: { $ref: '#/components/schemas/node' } } },
      node: { type: 'object', properties: { back: { $ref: '#/components/schemas/Node' } } },
    };
    const contract = (paths: JsonObject): string =>
      JSON.stringify({ openapi: '3.1.0', info: { title: 't', version: '1' }, paths, components: { schemas } });
    await writeFile(
      join(dir, 'schemas.yaml'),
      contract({
        '/things': { get: { operationId: 'getThings', responses: ok } },
        '/things/{id}': {
          get: {
            operationId: 'getThing',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: other,
          },
        },
      }),
    );
    const renamed = await runInit(options(dir, { input: 'schemas.yaml', mode: 'shared', dryRun: true }));
    expect(renamed.findings.filter((finding) => finding.level === 'E')).toEqual([]);
    expect(renamed.data['planned']).toContainEqual({ type: 'rename', kind: 'schema', from: 'node', to: 'Node2' });
    await writeFile(
      join(dir, 'routes.yaml'),
      contract({
        '/Users/list': { get: { operationId: 'listA', responses: ok } },
        '/users/all': { get: { operationId: 'listB', responses: ok } },
      }),
    );
    const refused = await runInit(options(dir, { input: 'routes.yaml', mode: 'shared', dryRun: true }));
    expect(refused.findings.map((finding) => `${finding.rule} ${finding.message.template}`)).toEqual([
      'IT-003 case-collision',
    ]);
    expect(refused.data['status']).toBe('refused');
  });

  it('names extractions with --extract-inline all and none with off', async () => {
    const dir = await withInput('init/features.yaml', 'features.yaml');
    const all = await runInit(options(dir, { input: 'features.yaml', extractInline: 'all', dryRun: true }));
    const off = await runInit(options(dir, { input: 'features.yaml', extractInline: 'off', dryRun: true }));
    const extractions = (result: typeof all): unknown[] =>
      (Array.isArray(result.data['planned']) ? result.data['planned'] : []).filter(
        (change) => isJsonObject(change) && change['type'] === 'extraction',
      );
    expect(extractions(all).length).toBeGreaterThan(0);
    expect(extractions(off)).toEqual([]);
  });
});

describe('init on the real cBridge contract', () => {
  it('imports it in shared mode and the gate passes', async () => {
    const dir = (await tempDir()).path;
    await cp(DATA, join(dir, 'cbridge.yaml'));
    const result = await runInit(
      options(dir, {
        input: 'cbridge.yaml',
        mode: 'shared',
        dropUnused: true,
        dryRun: true,
        operationIds: new Map([['GET /api/v1/clients/{}/settings/default', 'getClientDefaultSettings']]),
      }),
    );
    expect(result.findings.filter((finding) => finding.level === 'E')).toEqual([]);
    expect(data(result, 'gate')).toEqual({ equal: true, differences: 0 });
    expect(data(result, 'statistics')).toMatchObject({ endpoints: 164 });
    expect(result.findings.some((finding) => finding.rule === 'IT-002')).toBe(true);
  });
});
