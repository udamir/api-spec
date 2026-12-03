import { describe, expect, it } from 'vite-plus/test';
import { modelFile, treeDir, withFiles } from '../../../test/support/lint.ts';
import { runCli, type CliRun } from '../../../test/support/runCli.ts';
import { ordersFiles } from '../../../test/support/tree.ts';
import type { Finding, PlannedOperation } from '../../report/index.ts';
import { isJsonArray, isJsonObject, type Json, type JsonObject } from '../../util/index.ts';

const shared = ordersFiles('shared');
const PET = 'schemas/Pet.yaml';

/** The `data` member of a CLI run's report as an object. */
function dataOf(run: CliRun): JsonObject {
  const data = run.report?.data;
  return isJsonObject(data) ? data : {};
}

/** `[rule, kind]` of every planned fix of a run. */
function fixKinds(run: CliRun): readonly Json[] {
  const fixes = dataOf(run)['fixes'];
  return (isJsonArray(fixes) ? fixes : []).map((fix) =>
    isJsonObject(fix) ? [fix['rule'] ?? null, fix['kind'] ?? null] : null,
  );
}

function findingOf(run: CliRun, rule: string): Finding {
  const finding = run.report?.findings.find((item) => item.rule === rule);
  if (finding === undefined) throw new Error(`no ${rule} finding`);
  return finding;
}

function planOf(run: CliRun): readonly PlannedOperation[] {
  return run.report?.plan ?? [];
}

const FIXABLE = withFiles(shared, {
  'schemas/Cat.yaml': modelFile({ type: 'object' }),
  'schemas/Dog.yaml': modelFile({ type: 'object' }),
  [PET]: modelFile({
    type: 'object',
    properties: {
      a: { oneOf: [{ $ref: './Cat.yaml#/v1.0' }], discriminator: { propertyName: 'kind' } },
      b: { oneOf: [{ $ref: './Dog.yaml#/v1.0' }], discriminator: { propertyName: 'kind' } },
    },
  }),
  'schemas/Order Item.yaml': modelFile({ type: 'string' }),
  'types/OrderId.yaml': modelFile({ type: 'string', format: 'uuid', default: 1 }),
});

describe('aspec fix', () => {
  it('plans fixes read-only: tree edits, change groups, patches and file operations', async () => {
    const dir = await treeDir(FIXABLE);
    const result = await runCli(['fix', '--plan', '--report', 'json'], dir);
    expect(result.exitCode).toBe(1);
    expect(result.report?.command).toBe('fix');
    expect(planOf(result).map((op) => [op.id, op.action, op.path, op.to, op.resolves.length])).toEqual([
      ['fix-1', 'rename', 'schemas/Order Item.yaml', 'schemas/Order%20Item.yaml', 1],
      ['fix-2', 'update', PET, undefined, 2],
    ]);
    expect(planOf(result)[1]?.before).toHaveLength(64);
    expect(fixKinds(result)).toEqual([
      ['SC-011', 'edit'],
      ['SC-011', 'edit'],
      ['TR-003', 'edit'],
      ['SC-013', 'manual'],
    ]);
    expect(findingOf(result, 'SC-011').remediation.patch?.changes).toEqual({
      file: PET,
      add: [{ path: '/properties/a/discriminator/mapping', value: { Cat: './Cat.yaml#/v1.0' } }],
    });
    const [choice] = findingOf(result, 'SC-013').remediation.choices ?? [];
    expect(choice?.label).toBe('Remove the default');
    expect(choice?.patch?.changes).toEqual({
      file: 'types/OrderId.yaml',
      remove: [{ path: '/default' }],
    });
  });

  it('plans only the selected rules with --only', async () => {
    const dir = await treeDir(FIXABLE);
    const result = await runCli(['fix', '--plan', '--only', 'TR-003', '--report', 'json'], dir);
    expect(result.report?.plan?.map((op) => op.path)).toEqual(['schemas/Order Item.yaml']);
    expect(dataOf(result)['skipped']).toHaveLength(3);
  });

  it('plans nothing without a tree', async () => {
    const dir = await treeDir(withFiles(shared, { 'aspec.yaml': null }));
    const result = await runCli(['fix', '--plan', '--report', 'json'], dir);
    expect(result.exitCode).toBe(3);
    expect(result.report?.plan).toEqual([]);
  });

  it('refuses --write until migration capture exists, and needs exactly one mode', async () => {
    const dir = await treeDir(shared);
    const write = await runCli(['fix', '--write', '--report', 'json'], dir);
    expect(write.exitCode).toBe(2);
    expect(write.report?.findings[0]).toMatchObject({
      rule: 'IN-006',
      message: { template: 'not-available' },
      actual: '--write',
    });
    const both = await runCli(['fix', '--plan', '--write', '--report', 'json'], dir);
    expect(both.report?.findings[0]?.message.template).toBe('conflicting-options');
    const neither = await runCli(['fix', '--report', 'json'], dir);
    expect(neither.report?.findings[0]?.message.template).toBe('invalid-option');
    const unknown = await runCli(['fix', '--plan', '--only', 'XX-999', '--report', 'json'], dir);
    expect(unknown.report?.findings[0]?.message.template).toBe('unknown-rule');
  });

  it('passes a clean tree with an empty plan', async () => {
    const result = await runCli(['fix', '--plan'], await treeDir(shared));
    expect(result.exitCode).toBe(0);
    expect(result.report?.plan).toEqual([]);
  });
});
