/**
 * K4 and K5 on in-memory trees: a blocking finding of the replayed migration on the target that the migration on its
 * old base did not have becomes a conflict block, attributed to the change that wrote the node, else to a group whose
 * file is or reaches the finding's file, else to the first change; resolved ids are not raised again.
 */
import { describe, expect, it } from 'vite-plus/test';
import { modelFile } from '../support/lint.ts';
import { ordersBase } from '../support/migrate.ts';
import { fixtureFiles, memoryStore } from '../support/tree.ts';
import { cliRegistry } from '../../src/cli/catalog.ts';
import { CHECK_STAGES } from '../../src/cli/commands/check.ts';
import { DEFAULT_LAYOUT, readManifest } from '../../src/layout/index.ts';
import type { Stage } from '../../src/lint/index.ts';
import { createFinding } from '../../src/report/index.ts';
import {
  applyToBase,
  baseOfStore,
  storeOfFiles,
  type BaseTree,
  type ChangeGroup,
  type ExpectedOk,
  type GateCheck,
  type Migration,
} from '../../src/migrate/index.ts';
import { ruleConflicts } from '../../src/change/gate.ts';

async function check(extra: readonly Stage[] = []): Promise<GateCheck> {
  const manifest = (await readManifest(memoryStore(fixtureFiles('orders/shared')))).manifest;
  if (manifest === undefined) throw new Error('no manifest');
  return {
    manifest,
    stages: [...CHECK_STAGES, ...extra],
    rules: cliRegistry(),
    referenceDate: '2026-06-01T00:00:00.000Z',
  };
}

function migrationOf(tag: string, changes: readonly ChangeGroup[]): Migration {
  return { migration: tag, tag, title: tag, base: 'base', changes };
}

function applied(base: BaseTree, migration: Migration): ExpectedOk {
  const result = applyToBase({ base, migration, file: `migrations/${migration.tag}.yaml`, layout: DEFAULT_LAYOUT });
  if (!result.ok) throw new Error(JSON.stringify(result.findings.map((item) => [item.rule, item.actual])));
  return result;
}

async function conflicts(
  feature: readonly ChangeGroup[],
  target: readonly ChangeGroup[],
  options: { before?: boolean; resolved?: string[]; stages?: readonly Stage[] } = {},
) {
  const base = await ordersBase({ 'schemas/Unused.yaml': modelFile({ type: 'string' }) });
  const targetTree = await baseOfStore(
    storeOfFiles(applied(base, migrationOf('TG-1', target)).files),
    DEFAULT_LAYOUT,
    'target',
  );
  const migration = migrationOf('FE-1', feature);
  return ruleConflicts({
    result: applied(targetTree, migration),
    ...(options.before === false ? {} : { before: applied(base, migration) }),
    migration,
    layout: DEFAULT_LAYOUT,
    check: await check(options.stages),
    resolved: new Set(options.resolved ?? []),
  });
}

const PLAN = { file: 'schemas/Money.yaml', add: [{ path: '/properties/plan', value: { $ref: './Schedule.yaml' } }] };
const DELETE_SCHEDULE: ChangeGroup = { file: 'schemas/Schedule.yaml', delete: true };
const ENDPOINT: ChangeGroup = {
  file: 'api/orders/postOrderPlan.yaml',
  new: true,
  content: {
    'x-aspec-endpoint': 'POST /plans',
    summary: 'Plan',
    requestBody: { content: { 'application/json': { schema: { $ref: '../../schemas/Schedule.yaml' } } } },
    responses: { '204': { description: 'Planned' } },
  },
};

describe('rule conflicts (K4, K5)', () => {
  it('K4 at the change that wrote the node, with the endpoints that reach it; once per id; none when resolved', async () => {
    const found = await conflicts([PLAN], [DELETE_SCHEDULE]);
    expect(found.blocks.map((block) => [block.kind, block.file, block.path, block.change])).toEqual([
      ['K4', 'schemas/Money.yaml', '/properties/plan', { group: 0, list: 'add', index: 0 }],
    ]);
    expect(found.blocks[0]?.endpoints).toEqual(['GET /orders', 'GET /orders/{orderId}', 'POST /orders']);
    expect(found.blocks[0]?.migration).toEqual({ $ref: './Schedule.yaml' });
    expect(found.blocks[0]?.target).toBeUndefined();
    const id = found.blocks[0]?.id ?? '';
    expect((await conflicts([PLAN], [DELETE_SCHEDULE], { before: false })).blocks.map((block) => block.id)).toEqual([
      id,
    ]);
    const resolved = await conflicts([PLAN], [DELETE_SCHEDULE], { resolved: [id] });
    expect(resolved.blocks).toEqual([]);
    expect(resolved.gate.blocking.length).toBeGreaterThan(0);
  });

  it('K4 in a file no endpoint reaches has no endpoints', async () => {
    const found = await conflicts(
      [{ file: 'schemas/Schedule.yaml', add: [{ path: '/properties/kind', value: { $ref: './Unused.yaml' } }] }],
      [{ file: 'schemas/Unused.yaml', delete: true }],
    );
    expect(found.blocks.map((block) => [block.kind, block.file, block.endpoints])).toEqual([
      ['K4', 'schemas/Schedule.yaml', undefined],
    ]);
  });

  it('a finding in a file the migration did not write goes to the first change (a new or a deleted file)', async () => {
    const deleted = await conflicts([DELETE_SCHEDULE], [ENDPOINT]);
    expect(deleted.blocks.map((block) => [block.kind, block.file, block.path, block.change.list])).toContainEqual([
      'K4',
      'schemas/Schedule.yaml',
      '',
      'delete',
    ]);
    const created = await conflicts(
      [{ file: 'schemas/Extra.yaml', new: true, content: { type: 'string' } }, DELETE_SCHEDULE],
      [ENDPOINT],
    );
    expect(created.blocks.map((block) => [block.file, block.change.list])).toContainEqual([
      'schemas/Extra.yaml',
      'new',
    ]);
  });

  it('a finding without a file goes to the first change; a finding the old base had already is not a conflict', async () => {
    const both: Stage = {
      id: 'both-files',
      rules: ['RT-001'],
      needs: [],
      mandatory: false,
      run: (ctx) => ({
        findings:
          ctx.tree.files.has('schemas/Extra.yaml') && ctx.tree.files.has('schemas/Target.yaml')
            ? [createFinding(cliRegistry().require('RT-001'), { template: 'exception' })]
            : [],
      }),
    };
    const unlocated = await conflicts(
      [{ file: 'schemas/Extra.yaml', new: true, content: { type: 'string' } }],
      [{ file: 'schemas/Target.yaml', new: true, content: { type: 'string' } }],
      { stages: [both] },
    );
    expect(unlocated.blocks.map((block) => [block.kind, block.file, block.change.list, block.note])).toEqual([
      ['K4', 'schemas/Extra.yaml', 'new', 'RT-001 exception'],
    ]);
    const broken = {
      file: 'schemas/Money.yaml',
      add: [{ path: '/properties/plan', value: { $ref: './Missing.yaml' } }],
    };
    const known = await conflicts([broken], [DELETE_SCHEDULE]);
    expect(known.blocks).toEqual([]);
    expect(known.gate.blocking.length).toBeGreaterThan(0);
  });

  it('K5 when the change became breaking for an endpoint the target published', async () => {
    const found = await conflicts(
      [{ file: 'schemas/Schedule.yaml', add: [{ path: '/required/-', value: 'endTs' }] }],
      [ENDPOINT],
    );
    expect(found.blocks.map((block) => [block.kind, block.file, block.path, block.endpoints])).toEqual([
      ['K5', 'schemas/Schedule.yaml', '/required/-', ['POST /plans']],
    ]);
  });

  it('K5 follows the classifier: a property made readOnly leaves the request of an endpoint published meanwhile', async () => {
    // readOnly takes the property out of requests (compare's classifier), so it is a removal from POST /plans's
    // request body: breaking there, while the model alone (no endpoint on the old base) passed the gate.
    const readOnly = { file: 'schemas/Schedule.yaml', add: [{ path: '/properties/endTs/readOnly', value: true }] };
    expect((await conflicts([readOnly], [])).blocks).toEqual([]);
    const found = await conflicts([readOnly], [ENDPOINT]);
    expect(found.blocks.map((block) => [block.kind, block.file, block.path, block.endpoints])).toEqual([
      ['K5', 'schemas/Schedule.yaml', '/properties/endTs/readOnly', ['POST /plans']],
    ]);
    expect(found.gate.blocking.map((item) => item.rule)).toEqual(['RV-006']);
  });
});
