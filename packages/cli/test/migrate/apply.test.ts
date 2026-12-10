/**
 * Apply: determinism (twice gives the same bytes, capture after apply records nothing), crash safety at every
 * transaction boundary, and the round trip capture → apply on random edits (a property test).
 */
import fc from 'fast-check';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { appliedOk, migrationText, ordersBase, ordersRepo, treeTexts } from '../support/migrate.ts';
import { DEFAULT_LAYOUT, defaultManifest, readManifest, type Manifest } from '../../src/layout/index.ts';
import { FsStore } from '../../src/store/index.ts';
import { commitCrashpoints, recoverTransactions } from '../../src/txn/index.ts';
import {
  CrashpointError,
  configureCrashpoints,
  getProp,
  isJsonArray,
  isJsonObject,
  objectFromEntries,
  type Json,
} from '../../src/util/index.ts';
import { parseYaml, serializeYaml } from '../../src/yaml/index.ts';
import { runApply } from '../../src/migrate/apply.ts';
import { captureTree, compareFile } from '../../src/migrate/capture.ts';
import { applyToBase } from '../../src/migrate/expected.ts';
import { openMigration } from '../../src/migrate/open.ts';
import type { ChangeGroup } from '../../src/migrate/types.ts';

const FILE = 'migrations/LB-3101.yaml';
const CHANGES: readonly ChangeGroup[] = [
  { file: 'types/OrderStatus.yaml', add: [{ path: '/description', value: 'Status of an order' }] },
  { file: 'schemas/Schedule.yaml', rename: [{ path: '', to: 'schemas/plans/Schedule.yaml' }] },
];

afterEach(() => {
  configureCrashpoints(undefined);
});

async function prepared(): Promise<{ dir: string; manifest: Manifest }> {
  const repo = await ordersRepo();
  await writeFile(join(repo.dir, FILE), migrationText('LB-3101', repo.base, CHANGES));
  const manifest = (await readManifest(new FsStore(repo.dir))).manifest ?? defaultManifest();
  return { dir: repo.dir, manifest };
}

async function apply(dir: string, manifest: Manifest, write = true) {
  const open = await openMigration({ store: new FsStore(dir), git: { cwd: dir }, file: FILE });
  if (!open.ok) throw new Error('no migration');
  return runApply({ root: dir, git: { cwd: dir }, manifest, open, write });
}

describe('apply: determinism and crash safety', () => {
  it('gives the same bytes in two clones, twice, and leaves nothing to capture', async () => {
    const one = await prepared();
    const two = await prepared();
    expect((await apply(one.dir, one.manifest)).status).toBe('applied');
    expect((await apply(two.dir, two.manifest)).status).toBe('applied');
    expect(await treeTexts(one.dir)).toEqual(await treeTexts(two.dir));
    const again = await apply(one.dir, one.manifest);
    expect(again.status).toBe('up-to-date');
    const expected = again.expected;
    if (expected === undefined) throw new Error('no expected tree');
    const working = new Map(
      Object.entries(await treeTexts(one.dir)).map(([path, text]) => [path, new TextEncoder().encode(text)]),
    );
    expect(captureTree({ expected, working, layout: DEFAULT_LAYOUT }).groups).toEqual([]);
  });

  it('leaves the old tree or the new one after a crash at every boundary of the transaction', async () => {
    const reference = await prepared();
    const old = await treeTexts(reference.dir);
    const planned = await apply(reference.dir, reference.manifest, false);
    expect((await apply(reference.dir, reference.manifest)).status).toBe('applied');
    const fresh = await treeTexts(reference.dir);
    const points = commitCrashpoints(planned.plan.length);
    expect(points.length).toBeGreaterThan(5);
    for (const point of points) {
      const run = await prepared();
      configureCrashpoints({ names: new Set([point]), mode: 'throw' });
      await expect(apply(run.dir, run.manifest)).rejects.toBeInstanceOf(CrashpointError);
      configureCrashpoints(undefined);
      await recoverTransactions(run.dir);
      const tree = await treeTexts(run.dir);
      expect([old, fresh]).toContainEqual(tree);
    }
  }, 120_000);
});

type Edit = (files: Map<string, Json>) => void;

function edit(path: string, change: (content: Record<string, Json>) => void): Edit {
  return (files) => {
    const value = files.get(path);
    if (value === undefined || !isJsonObject(value)) return;
    const version = Object.keys(value).find((key) => key.startsWith('v'));
    const content = version === undefined ? value : getProp(value, version);
    if (content === undefined || !isJsonObject(content)) return;
    const copy: Record<string, Json> = { ...content };
    change(copy);
    files.set(path, version === undefined ? copy : { ...value, [version]: copy });
  };
}

const NAME = fc.constantFrom('alpha', 'beta', 'gamma', 'delta');
const TEXT = fc.constantFrom('First', 'Second', 'Third');

const EDITS: fc.Arbitrary<Edit> = fc.oneof(
  fc.tuple(NAME, fc.constantFrom('string', 'integer', 'boolean')).map(([name, type]) =>
    edit('schemas/Schedule.yaml', (content) => {
      const properties = content['properties'];
      if (isJsonObject(properties)) content['properties'] = { ...properties, [name]: { type } };
    }),
  ),
  NAME.map((name) =>
    edit('schemas/Schedule.yaml', (content) => {
      const properties = content['properties'];
      if (isJsonObject(properties))
        content['properties'] = objectFromEntries(
          Object.entries(properties).filter(([key]) => key !== name && key !== 'endTs'),
        );
    }),
  ),
  TEXT.map((text) =>
    edit('schemas/Order.yaml', (content) => {
      content['description'] = text;
    }),
  ),
  NAME.map((name) =>
    edit('types/OrderStatus.yaml', (content) => {
      const values = content['enum'];
      if (isJsonArray(values) && !values.includes(name)) content['enum'] = [...values, name];
    }),
  ),
  fc.tuple(NAME, TEXT).map(([name, text]) =>
    edit('api/orders/listOrders.yaml', (content) => {
      const parameters = content['parameters'];
      if (isJsonArray(parameters) && !parameters.some((item) => isJsonObject(item) && item['name'] === name))
        content['parameters'] = [...parameters, { name, in: 'query', description: text, schema: { type: 'string' } }];
    }),
  ),
  TEXT.map((text) =>
    edit('api/orders/getOrder.yaml', (content) => {
      content['summary'] = text;
    }),
  ),
  fc.constant<Edit>((files) => {
    files.set('types/Kind.yaml', { type: 'string', enum: ['a', 'b'] });
  }),
  fc.constant<Edit>((files) => {
    files.delete('schemas/Schedule.yaml');
  }),
);

describe('capture then apply (property)', () => {
  it('reproduces any edited tree', async () => {
    const base = await ordersBase();
    const start = await appliedOk([], base);
    await fc.assert(
      fc.asyncProperty(fc.array(EDITS, { maxLength: 6 }), async (edits) => {
        const values = new Map<string, Json>();
        for (const [path, bytes] of start.files) {
          const parsed = parseYaml(new TextDecoder().decode(bytes));
          if (parsed.ok) values.set(path, parsed.value);
        }
        for (const change of edits) change(values);
        const working = new Map(
          [...values].map(([path, value]) => [path, new TextEncoder().encode(serializeYaml(value, { header: true }))]),
        );
        const captured = captureTree({ expected: start, working, layout: DEFAULT_LAYOUT });
        expect(captured.findings.filter((item) => item.level === 'E')).toEqual([]);
        const migration = { migration: 'LB-1', tag: 'LB-1', title: 't', base: 'base', changes: captured.groups };
        const result = applyToBase({ base, migration, file: 'migrations/LB-1.yaml', layout: DEFAULT_LAYOUT });
        if (!result.ok) throw new Error(JSON.stringify(result.findings.map((item) => item.message.template)));
        for (const [path, bytes] of working) {
          if (path === 'migrations.yaml') continue;
          expect([path, compareFile(path, bytes, { expected: result, layout: DEFAULT_LAYOUT }).status]).toEqual([
            path,
            expect.stringMatching(/^(same|derived)$/),
          ]);
        }
        expect([...result.files.keys()].filter((path) => path !== 'migrations.yaml' && !working.has(path))).toEqual([]);
      }),
      { numRuns: 60 },
    );
  });
});
