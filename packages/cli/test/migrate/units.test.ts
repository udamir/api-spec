/**
 * Building blocks of the migrate module: references, differences, the expected-tree cache, the gate's helpers, tree
 * edits, the watch loop and the record of the last apply.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { endpointFile, modelFile } from '../support/lint.ts';
import { appliedOk, fileText, migrationText, ordersBase, ordersRepo } from '../support/migrate.ts';
import { gitSandbox } from '../support/gitSandbox.ts';
import { tempDir } from '../support/tempDir.ts';
import { DEFAULT_LAYOUT, defaultManifest } from '../../src/layout/index.ts';
import { ROOT_CONTEXTS } from '../../src/oas/index.ts';
import { CORE_REGISTRY, createFinding } from '../../src/report/index.ts';
import { MemoryStore } from '../../src/store/index.ts';
import { readRecord, stagedGate, uncapturedFiles } from '../../src/migrate/apply.ts';
import { applyTreeEdits, editValue } from '../../src/migrate/edits.ts';
import {
  applyToBase,
  cachedExpected,
  expectedKey,
  readBase,
  textOf,
  EXPECTED_CACHE,
} from '../../src/migrate/expected.ts';
import { changeAt, migrationGate, stableKey, withChanges } from '../../src/migrate/gate.ts';
import { openMigrationFiles } from '../../src/migrate/open.ts';
import { refSites, refTarget, withoutVersion, withVersion } from '../../src/migrate/refs.ts';
import { setAtPointer } from '../../src/migrate/state.ts';
import { equivalent } from '../../src/migrate/tidy.ts';
import { firstDifference, replay, treeDifferences } from '../../src/migrate/verify.ts';
import { watchApply } from '../../src/migrate/watch.ts';
import { MIGRATE_REGISTRY } from '../../src/migrate/rules.ts';
import type { Stage } from '../../src/lint/index.ts';

const ENCODER = new TextEncoder();
const MIGRATION = { migration: 'LB-1', tag: 'LB-1', title: 't', base: 'base', changes: [] };

/** An engine finding of OA-002 for an engine rule code. */
function engine(code: string) {
  return createFinding(CORE_REGISTRY.require('OA-002'), { template: 'engine', file: 'api/x.yaml', vars: { code } });
}

describe('references', () => {
  it('finds $ref members and discriminator mappings that name files', () => {
    const content = {
      oneOf: [{ $ref: './Cat.yaml#/v1.0' }],
      discriminator: { propertyName: 'kind', mapping: { a: 'Cat', b: 'Cat.yaml', c: '#/x', d: './Dog.yaml', e: 1 } },
    };
    const sites = refSites({ kind: 'schema-model', content }, ROOT_CONTEXTS.schema);
    expect(sites.map((site) => site.ref)).toEqual(['./Cat.yaml#/v1.0', 'Cat.yaml', '#/x', './Dog.yaml']);
    expect(
      refSites({ kind: 'schema-model', content: { discriminator: { propertyName: 'k' } } }, ROOT_CONTEXTS.schema),
    ).toEqual([]);
    expect(refSites({ kind: 'unknown', content: null }, ROOT_CONTEXTS.plain)).toEqual([]);
    expect(refTarget('schemas/A.yaml', 'https://example.com/x.yaml')).toBeUndefined();
  });

  it('sets and drops version segments, keeping the rest of the fragment as written', () => {
    expect(withVersion('a.yaml', 'v1.2')).toBe('a.yaml#/v1.2');
    expect(withVersion('a.yaml#', 'v1.2')).toBe('a.yaml#/v1.2');
    expect(withVersion('a.yaml#/A%3AB', 'v1.2')).toBe('a.yaml#/v1.2/A%3AB');
    expect(withVersion('a.yaml#/v1.0', 'v1.2')).toBe('a.yaml#/v1.2');
    expect(withVersion('a.yaml#/v1.0/X', 'v2.0')).toBe('a.yaml#/v2.0/X');
    expect(withVersion('a.yaml#%E0', 'v1.0')).toBe('a.yaml#/v1.0%E0');
    expect(withoutVersion('a.yaml#/v1.0')).toBe('a.yaml');
    expect(withoutVersion('a.yaml#/v1.0/X')).toBe('a.yaml#/X');
    expect(withoutVersion('a.yaml#/X')).toBe('a.yaml#/X');
    expect(withoutVersion('a.yaml')).toBe('a.yaml');
    expect(withoutVersion('a.yaml#%E0')).toBe('a.yaml#%E0');
  });

  it('keeps unresolvable references and self references when files move or are copied', async () => {
    const node = modelFile({
      type: 'object',
      properties: { next: { $ref: './Node.yaml#/v1.0' }, far: { $ref: 'https://x.test/a.yaml' } },
    });
    const base = await ordersBase({ 'schemas/Node.yaml': node });
    const moved = await appliedOk(
      [
        { file: 'schemas/Copy.yaml', new: true, from: 'schemas/Node.yaml' },
        { file: 'schemas/Node.yaml', rename: [{ path: '', to: 'schemas/deep/Node.yaml' }] },
        { file: 'schemas/deep/Node.yaml', rename: [{ path: '', to: 'schemas/deeper/Node.yaml' }] },
      ],
      base,
    );
    expect(fileText(moved, 'schemas/Copy.yaml')).toContain('$ref: ./Copy.yaml#/v1.0');
    expect(fileText(moved, 'schemas/deeper/Node.yaml')).toContain('$ref: https://x.test/a.yaml');
    expect(fileText(moved, 'schemas/deeper/Node.yaml')).toContain('$ref: ./Node.yaml#/v1.1');
  });
});

describe('differences and replays', () => {
  it('finds the first differing node of two values', () => {
    // equal members in another order: the two key orders, not two objects that read the same
    expect(firstDifference({ a: 1, b: 2 }, { b: 2, a: 1 })).toEqual({
      pointer: '',
      expected: ['a', 'b'],
      actual: ['b', 'a'],
      order: true,
    });
    expect(firstDifference({ a: [1, 2] }, { a: [1, 3] })).toEqual({ pointer: '/a/1', expected: 2, actual: 3 });
    expect(firstDifference({ a: 1 }, { a: 1, b: 2 })).toEqual({ pointer: '/b', actual: 2 });
    expect(firstDifference(undefined, 1)).toEqual({ pointer: '', actual: 1 });
    expect(firstDifference([1], [1, 2])).toEqual({ pointer: '', expected: [1], actual: [1, 2] });
    expect(firstDifference(1, 1)).toBeUndefined();
  });

  it('reports unparsable files and header-only changes as RV-016, and replays nothing as the base', async () => {
    const files = new Map([
      [
        'schemas/A.yaml',
        ENCODER.encode(
          '# Generated by aspec from migrations. Change it through a migration: write one and run aspec migration apply, or edit this file and run aspec migration capture.\na: 1\n',
        ),
      ],
      ['schemas/B.yaml', ENCODER.encode('b: 1\n')],
    ]);
    const store = new MemoryStore({ 'schemas/A.yaml': 'a: 1\n', 'schemas/B.yaml': 'b: [\n' });
    const found = await treeDifferences({ files, store, layout: DEFAULT_LAYOUT });
    expect(found.map((item) => `${item.message.template} ${item.location.file ?? ''}`)).toEqual([
      'header schemas/A.yaml',
      'changed schemas/B.yaml',
    ]);
    const base = await ordersBase();
    const empty = await replay({ base, migrations: [], layout: DEFAULT_LAYOUT });
    expect(empty.ok && 'empty' in empty).toBe(true);
  });

  it('sets nodes inside arrays', () => {
    expect(setAtPointer({ a: [1, 2, 3] }, '/a/1', 9)).toEqual({ a: [1, 9, 3] });
  });
});

describe('the expected tree', () => {
  it('reads a base with its own manifest layout, else with the given one', async () => {
    const repo = await gitSandbox();
    await repo.write({
      'endpoints/x/getX.yaml': endpointFile('GET /x'),
      'aspec.yaml': 'format: 1\nname: a\napiFolder: /endpoints\n',
    });
    const own = await repo.commit('own layout');
    expect((await readBase({ cwd: repo.dir }, own, DEFAULT_LAYOUT)).state.has('endpoints/x/getX.yaml')).toBe(true);
    await repo.write({ 'aspec.yaml': 'format: [\n' });
    const broken = await repo.commit('broken manifest');
    expect((await readBase({ cwd: repo.dir }, broken, DEFAULT_LAYOUT)).state.has('endpoints/x/getX.yaml')).toBe(false);
    await repo.remove(['aspec.yaml']);
    const none = await repo.commit('no manifest');
    // a commit without a manifest holds no tree: applying on it would delete the tree (MN-011)
    await expect(readBase({ cwd: repo.dir }, none, DEFAULT_LAYOUT)).rejects.toMatchObject({
      seed: { rule: 'MN-011', template: 'base-without-tree', actual: none },
    });
  });

  it('needs a base commit (MN-009) and refuses model-shaped content of new model files (RV-013)', async () => {
    await expect(readBase({ cwd: '.' }, undefined, DEFAULT_LAYOUT)).rejects.toMatchObject({
      seed: { rule: 'MN-009', actual: null },
    });
    const base = await ordersBase();
    const migration = {
      ...MIGRATION,
      changes: [{ file: 'schemas/X.yaml', new: true as const, content: { 'v1.0': {}, migrations: {} } }],
    };
    const result = applyToBase({ base, migration, file: 'migrations/LB-1.yaml', layout: DEFAULT_LAYOUT });
    expect(result.ok ? [] : result.findings.map((item) => `${item.rule} ${item.message.template}`)).toEqual([
      'RV-013 derived-value',
    ]);
    expect(textOf(undefined)).toBeUndefined();
  });

  it('keeps an inventory that already lists the migration and preserves unparsable base files', async () => {
    const base = await ordersBase({
      'migrations.yaml': '# Generated\nmigrations:\n  - $ref: ./migrations/LB-1.yaml\n',
      'schemas/Broken.yaml': 'a: [\n',
    });
    const result = applyToBase({ base, migration: MIGRATION, file: 'migrations/LB-1.yaml', layout: DEFAULT_LAYOUT });
    if (!result.ok) throw new Error('failed');
    expect(fileText(result, 'migrations.yaml')).toBe('# Generated\nmigrations:\n  - $ref: ./migrations/LB-1.yaml\n');
    expect(fileText(result, 'schemas/Broken.yaml')).toBe('a: [\n');
  });

  it('caches the expected files by base, migration, manifest and aspec version', async () => {
    const repo = await ordersRepo();
    const manifest = defaultManifest();
    const migration = { ...MIGRATION, base: repo.base };
    const input = { git: { cwd: repo.dir }, root: repo.dir, migration, file: 'migrations/LB-1.yaml', manifest };
    const first = await cachedExpected(input);
    const second = await cachedExpected(input);
    expect(first.ok && second.ok && [...second.files.keys()]).toEqual(first.ok && [...first.files.keys()]);
    await writeFile(join(repo.dir, EXPECTED_CACHE, `${expectedKey(input)}.json`), '{"files": 1}');
    expect((await cachedExpected(input)).ok).toBe(true);
    await writeFile(join(repo.dir, EXPECTED_CACHE, `${expectedKey(input)}.json`), 'not json');
    expect((await cachedExpected(input)).ok).toBe(true);
    const { base: _unused, ...unbased } = MIGRATION;
    expect(_unused).toBe('base');
    expect(expectedKey({ migration: unbased, manifest })).toMatch(/^[0-9a-f]{64}$/);
    const failing = {
      ...input,
      migration: { ...migration, changes: [{ file: 'x/none.yaml', remove: [{ path: '/a' }] }] },
    };
    expect((await cachedExpected(failing)).ok).toBe(false);
  });
});

describe('the gate', () => {
  it('lets a deprecated endpoint with a successor go, by link or by a successor naming it', async () => {
    const linked = endpointFile('GET /old', {
      deprecated: true,
      'x-aspec-superseded-by': 'getNew',
      responses: { '200': { description: 'ok' } },
    });
    const plain = endpointFile('GET /old', { deprecated: true, responses: { '200': { description: 'ok' } } });
    const successor = endpointFile('GET /new', {
      'x-aspec-supersedes': 'getOld',
      responses: { '200': { description: 'ok' } },
    });
    for (const [old, extra] of [
      [linked, {}],
      [plain, { 'api/new/getNew.yaml': successor }],
    ] as const) {
      const base = await ordersBase({ 'api/old/getOld.yaml': old, ...extra });
      const expected = await appliedOk([{ file: 'api/old/getOld.yaml', delete: true }], base);
      expect((await migrationGate({ expected, layout: DEFAULT_LAYOUT, tag: 'LB-1' })).blocking).toEqual([]);
    }
    const base = await ordersBase({ 'api/old/getOld.yaml': plain, 'schemas/Broken.yaml': 'a: [\n' });
    const refused = await migrationGate({
      expected: await appliedOk([{ file: 'api/old/getOld.yaml', delete: true }], base),
      layout: DEFAULT_LAYOUT,
      tag: 'LB-1',
    });
    expect(refused.blocking.map((item) => item.rule)).toEqual(['RV-006']);
  });

  it('refuses when a check stage of the gate fails internally (an internal error is never a pass)', async () => {
    const expected = await appliedOk([{ file: 'schemas/Order.yaml', add: [{ path: '/description', value: 'd' }] }]);
    const broken: Stage = {
      id: 'broken',
      rules: [],
      needs: [],
      mandatory: true,
      run: () => {
        throw new Error('boom');
      },
    };
    const check = {
      manifest: defaultManifest(),
      stages: [broken],
      rules: MIGRATE_REGISTRY,
      referenceDate: '2026-06-01',
    };
    const result = await migrationGate({ expected, layout: DEFAULT_LAYOUT, tag: 'LB-1', check });
    expect(result.blocking.map((item) => [item.rule, item.message.template, item.actual])).toEqual([
      ['RT-006', 'refused', ['broken']],
    ]);
  });

  it('locates findings in the change that wrote the node and keys them across version moves', async () => {
    const expected = await appliedOk([{ file: 'schemas/Order.yaml', add: [{ path: '/description', value: 'd' }] }]);
    const located = createFinding(CORE_REGISTRY.require('RT-001'), {
      template: 'exception',
      file: 'schemas/Order.yaml',
      pointer: '/v1.1/description',
    });
    const kept = createFinding(CORE_REGISTRY.require('RT-001'), {
      template: 'exception',
      file: 'schemas/Order.yaml',
      change: { migration: 'X', group: 9, list: 'add', index: 0 },
    });
    const bare = createFinding(CORE_REGISTRY.require('RT-001'), { template: 'exception' });
    const whole = createFinding(CORE_REGISTRY.require('RT-001'), { template: 'exception', file: 'types/Code.yaml' });
    const [one, two, three, four] = withChanges([located, kept, bare, whole], expected);
    expect(one?.location.change).toMatchObject({ group: 0, list: 'add' });
    expect(two?.location.change?.group).toBe(9);
    expect(three).toBe(bare);
    expect(four).toBe(whole);
    expect(changeAt(expected.applied.origins, { file: 'schemas/Order.yaml', pointer: '/type' })).toBeUndefined();
    const versions = new Set(['v1.0', 'v1.1']);
    expect(stableKey(located, versions)).toBe(
      stableKey({ ...located, location: { file: 'schemas/Order.yaml', pointer: '/v1.0/description' } }, versions),
    );
    expect(stableKey(bare, versions)).toContain('RT-001');
    expect(stableKey(engine('operation-operationId'), versions)).not.toBe(
      stableKey(engine('operation-operationId-unique'), versions),
    );
  });

  it('treats different results as not equivalent', async () => {
    const one = await appliedOk([{ file: 'schemas/Order.yaml', add: [{ path: '/description', value: 'a' }] }]);
    const two = await appliedOk([{ file: 'schemas/Order.yaml', add: [{ path: '/description', value: 'b' }] }]);
    const three = await appliedOk([{ file: 'openapi.yaml', add: [{ path: '/info/description', value: 'b' }] }]);
    expect(equivalent(one, one)).toBe(true);
    expect(equivalent(one, two)).toBe(false);
    expect(equivalent(one, three)).toBe(false);
  });
});

describe('tree edits of the fix planner', () => {
  it('adds, replaces, removes and renames, refusing pointers that do not fit', () => {
    expect(editValue({ a: [1, 2] }, { file: 'f', pointer: '/a/1', op: 'add', value: 9 })).toEqual({ a: [1, 9, 2] });
    expect(editValue({ a: [1, 2] }, { file: 'f', pointer: '/a/-', op: 'add', value: 9 })).toEqual({ a: [1, 2, 9] });
    expect(editValue({ a: [1, 2] }, { file: 'f', pointer: '/a/0', op: 'remove' })).toEqual({ a: [2] });
    expect(editValue({ a: { b: 1 } }, { file: 'f', pointer: '/a/b', op: 'replace', value: 2 })).toEqual({
      a: { b: 2 },
    });
    expect(editValue({ a: 1 }, { file: 'f', pointer: '/b', op: 'add' })).toEqual({ a: 1, b: null });
    expect(editValue({ a: 1 }, { file: 'f', pointer: '/x/y', op: 'add', value: 1 })).toBeUndefined();
    expect(editValue({ a: 1 }, { file: 'f', pointer: '/x', op: 'replace', value: 1 })).toBeUndefined();
    expect(editValue({ a: [1] }, { file: 'f', pointer: '/a/7', op: 'add', value: 1 })).toBeUndefined();
    expect(editValue({ a: 1 }, { file: 'f', pointer: '/a/b', op: 'add', value: 1 })).toBeUndefined();
    expect(editValue({ a: 1 }, { file: 'f', pointer: '', op: 'add', value: 1 })).toBeUndefined();
    const files = new Map([['a.yaml', ENCODER.encode('a: 1\n')]]);
    const renamed = applyTreeEdits(files, [
      { file: 'a.yaml', pointer: '', op: 'rename', to: 'b.yaml' },
      { file: 'b.yaml', pointer: '/a', op: 'replace', value: 2 },
    ]);
    expect(textOf(renamed?.get('b.yaml'))).toBe('a: 2\n');
    expect(applyTreeEdits(files, [{ file: 'none.yaml', pointer: '/a', op: 'remove' }])).toBeUndefined();
    expect(applyTreeEdits(files, [{ file: 'a.yaml', pointer: '/z/y', op: 'remove' }])).toBeUndefined();
    expect(applyTreeEdits(files, [{ file: 'a.yaml', pointer: '', op: 'rename' }])?.has('a.yaml')).toBe(true);
  });
});

describe('the watch loop', () => {
  it('ends when aborted, before or after it started, and ignores files outside the tree', async () => {
    const dir = (await tempDir()).path;
    const aborted = new AbortController();
    aborted.abort();
    let applies = 0;
    const input = {
      root: dir,
      migration: 'migrations/A.yaml',
      layout: DEFAULT_LAYOUT,
      debounceMs: 10,
      onApply: () => undefined,
      uncaptured: async () => [],
    };
    expect(await watchApply({ ...input, signal: aborted.signal, apply: async () => applies++ })).toEqual({
      reason: 'aborted',
    });
    const later = new AbortController();
    const running = watchApply({ ...input, signal: later.signal, apply: async () => applies++ });
    await mkdir(join(dir, 'notes'), { recursive: true });
    await writeFile(join(dir, 'notes/readme.txt'), 'x');
    await writeFile(join(dir, 'openapi.yaml'), 'x: 1\n');
    await new Promise((resolve) => setTimeout(resolve, 100));
    later.abort();
    later.abort();
    expect(await running).toEqual({ reason: 'aborted' });
  });
});

describe('the record of the last apply and uncaptured edits', () => {
  it('ignores a record that does not parse or lacks members', async () => {
    const dir = (await tempDir()).path;
    await mkdir(join(dir, '.aspec'), { recursive: true });
    for (const text of ['not json', '[]', '{"migration": 1}', '{"migration":"m","base":"b","digest":"d","files":1}']) {
      await writeFile(join(dir, '.aspec/applied.json'), text);
      expect(await readRecord(dir)).toBeUndefined();
    }
    await writeFile(
      join(dir, '.aspec/applied.json'),
      '{"migration":"m","base":"b","digest":"d","files":{"a":"h","b":1}}',
    );
    expect((await readRecord(dir))?.files).toEqual(new Map([['a', 'h']]));
  });

  it('has no uncaptured edits on an unborn branch without a record', async () => {
    const repo = await gitSandbox();
    const expected = await appliedOk([]);
    expect(
      await uncapturedFiles({
        git: repo,
        root: repo.dir,
        manifest: defaultManifest(),
        file: 'migrations/LB-1.yaml',
        expected,
      }),
    ).toEqual([]);
  });

  it('gates a staged tree that is not the expected tree', async () => {
    const expected = await appliedOk([]);
    const after = new MemoryStore({ 'schemas/Extra.yaml': 'a: 1\n' });
    const outcome = await stagedGate(
      expected,
      DEFAULT_LAYOUT,
    )({ mode: 'migration', before: after, after, changes: [] });
    expect(outcome.ok ? [] : outcome.findings.map((item) => item.message.template)).toContain('added');
  });

  it('finds open migrations whose base is unknown or whose file is gone', async () => {
    const repo = await ordersRepo();
    const inventory = '# Generated\nmigrations:\n  - $ref: ./migrations/LB-1.yaml\n';
    await repo.write({ 'migrations.yaml': inventory });
    const store = (files: Record<string, string>) => new MemoryStore({ 'migrations.yaml': inventory, ...files });
    expect(await openMigrationFiles({ store: store({}), git: repo })).toEqual([]);
    expect(
      await openMigrationFiles({
        store: store({ 'migrations/LB-1.yaml': migrationText('LB-1', 'f'.repeat(40), []) }),
        git: repo,
      }),
      // a base that is not available cannot show the migration merged: it stays open (verification asks for it)
    ).toEqual(['migrations/LB-1.yaml']);
    expect(
      await openMigrationFiles({
        store: store({ 'migrations/LB-1.yaml': migrationText('LB-1', repo.base, []) }),
        git: repo,
      }),
    ).toEqual(['migrations/LB-1.yaml']);
    expect(await openMigrationFiles({ store: store({ 'migrations/LB-1.yaml': 'tag: LB-1\n' }), git: repo })).toEqual(
      [],
    );
  });
});
