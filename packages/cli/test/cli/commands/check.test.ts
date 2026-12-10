import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { CATALOG, model } from '../../support/bundleFixture.ts';
import { gitSandbox } from '../../support/gitSandbox.ts';
import { endpointFile, modelFile, treeDir, withFiles } from '../../support/lint.ts';
import { runCli, type CliRun } from '../../support/runCli.ts';
import { ordersFiles } from '../../support/tree.ts';
import { ASPEC_VERSION } from '../../../src/report/index.ts';
import { runGit } from '../../../src/vcs/index.ts';
import { isJsonArray, isJsonObject, type JsonObject } from '../../../src/util/index.ts';
import { cliRegistry } from '../../../src/cli/catalog.ts';
import { collect, reportFilter, selectRules } from '../../../src/cli/commands/check.ts';

const shared = ordersFiles('shared');

/** The orders tree with an error (SC-013), a normalization (TR-003) and a warning (IS-011). */
const FINDINGS = withFiles(shared, {
  'types/OrderId.yaml': modelFile({ type: 'string', format: 'uuid', default: 1 }),
  'schemas/Order Item.yaml': modelFile({ type: 'string' }),
  'api/orders/listOrders.yaml': (shared['api/orders/listOrders.yaml'] ?? '').replace(
    '  - name: limit\n    in: query',
    '  - name: Accept\n    in: header',
  ),
});

/** The files of the findings of a CLI run. */
function filesOf(run: CliRun): readonly (string | undefined)[] {
  return (run.report?.findings ?? []).map((finding) => finding.location.file);
}

/** The `data` member of a CLI run's report as an object. */
function dataOf(run: CliRun): JsonObject {
  const data = run.report?.data;
  return isJsonObject(data) ? data : {};
}

const WARNING_ONLY = withFiles(shared, {
  'api/orders/listOrders.yaml': FINDINGS['api/orders/listOrders.yaml'] ?? '',
});

describe('aspec check', () => {
  it('passes the orders example trees', async () => {
    for (const mode of ['shared', 'isolated'] as const) {
      const result = await runCli(['check'], await treeDir(ordersFiles(mode)));
      expect(result.exitCode).toBe(0);
      expect(result.report?.findings).toEqual([]);
      expect(result.report?.referenceDate).toEqual({ date: '2026-06-01T00:00:00.000Z', source: 'clock' });
      expect(result.report?.manifestDigest).toHaveLength(64);
      expect(result.report?.sourceDigest).toHaveLength(64);
    }
  });

  it('renders stable reports in every format', async () => {
    const dir = await treeDir(FINDINGS);
    const formats = ['text', 'json', 'md', 'sarif', 'gitlab-codequality'];
    for (const format of formats) {
      const result = await runCli(['check', '--report', format], dir);
      expect(result.exitCode).toBe(1);
      // The release version is stamped into every report; the snapshot keeps a placeholder so a version bump changes nothing.
      expect(result.stdout.replaceAll(`"${ASPEC_VERSION}"`, '"<aspec-version>"')).toMatchSnapshot(format);
      expect((await runCli(['check', '--report', format], dir)).stdout).toBe(result.stdout);
    }
  });

  it('narrows the report with filters, never the exit code', async () => {
    const dir = await treeDir(FINDINGS);
    const all = await runCli(['check', '--report', 'json'], dir);
    expect(all.report?.counts.byLevel).toEqual({ E: 2, N: 1, W: 1, I: 0 });
    const filters = [
      ['--level', 'W'],
      ['--file', 'schemas/**'],
      ['--endpoint', 'listOrders'],
      ['--endpoint', 'GET /orders'],
      ['--max-findings', '0'],
      ['--level', 'I', '--file', 'nothing'],
    ];
    for (const filter of filters) {
      const result = await runCli(['check', ...filter, '--report', 'json'], dir);
      expect(result.exitCode).toBe(all.exitCode);
      expect(result.report?.counts).toEqual(all.report?.counts);
    }
    const byEndpoint = await runCli(['check', '--endpoint', 'listOrders', '--report', 'json'], dir);
    expect(byEndpoint.report?.findings.map((f) => f.rule)).toEqual(['IS-011']);
  });

  it('makes warnings blocking with --strict', async () => {
    const dir = await treeDir(WARNING_ONLY);
    expect((await runCli(['check'], dir)).exitCode).toBe(0);
    expect((await runCli(['check', '--strict'], dir)).exitCode).toBe(1);
  });

  it('checks only selected rules with --rules', async () => {
    const dir = await treeDir(FINDINGS);
    const result = await runCli(['check', '--rules', 'TR-003,IS', '--report', 'json'], dir);
    expect(result.report?.findings.map((f) => f.rule)).toEqual(['IS-011', 'TR-003']);
    expect(result.exitCode).toBe(5);
  });

  it('analyses composition through the bundle merge (BD-001 at the projection file)', async () => {
    const conflict = model('  $ref: ./Item.yaml#/v1.0\n  properties:\n    name:\n      type: integer\n');
    const dir = await treeDir({ ...CATALOG, 'schemas/Item/summary.yaml': conflict });
    const result = await runCli(['check', '--rules', 'BD', '--report', 'json'], dir);
    expect(result.exitCode).toBe(1);
    expect(result.report?.findings.map((f) => [f.rule, f.location.file])).toEqual([
      ['BD-001', 'schemas/Item/summary.yaml'],
    ]);
    expect(result.report?.coverage.find((entry) => entry.stage === 'composition')?.state).toBe('completed');
  });

  it('applies the manifest lint policy at the reference date', async () => {
    const manifest = `${shared['aspec.yaml'] ?? ''}lint:\n  exceptions:\n    - rule: IS-011\n      reason: legacy client\n      expires: '2026-03-01'\n`;
    const dir = await treeDir(withFiles(WARNING_ONLY, { 'aspec.yaml': manifest }));
    const before = await runCli(['check', '--strict', '--as-of', '2026-02-01', '--report', 'json'], dir);
    expect(before.exitCode).toBe(0);
    expect(before.report?.data).toMatchObject({ suppressed: 1 });
    expect(before.report?.referenceDate).toEqual({ date: '2026-02-01T00:00:00.000Z', source: 'option' });
    const after = await runCli(['check', '--strict', '--as-of', '2026-03-02'], dir);
    expect(after.exitCode).toBe(1);
    const refused = withFiles(shared, {
      'aspec.yaml': `${shared['aspec.yaml'] ?? ''}lint:\n  severities:\n    RF-002: 'off'\n`,
    });
    const config = await runCli(['check', '--report', 'json'], await treeDir(refused));
    expect(config.exitCode).toBe(2);
    expect(config.report?.findings.map((f) => [f.rule, f.location.pointer])).toEqual([
      ['IN-006', '/lint/severities/RF-002'],
    ]);
  });

  it('checks migration files and the inventory', async () => {
    const files = withFiles(shared, {
      'migrations/LB-1.yaml': 'migration: LB-1\ntag: LB-2\ntitle: x\nchanges: []\n',
      'migrations/LB-2.yaml': 'migration: LB-2\ntag: LB-2\nbogus: 1\n',
      'migrations/notes.txt': 'ignored',
      'migrations.yaml': 'migrations:\n  - $ref: nope\n',
    });
    const result = await runCli(['check', '--rules', 'RV', '--report', 'json'], await treeDir(files));
    const found = new Set(result.report?.findings.map((f) => `${f.rule} ${f.location.file ?? ''}`));
    expect([...found]).toEqual([
      'RV-005 migrations.yaml',
      'RV-004 migrations/LB-1.yaml',
      'RV-013 migrations/LB-2.yaml',
    ]);
  });

  it('refuses invalid options with IN-006 (exit 2)', async () => {
    const dir = await treeDir(shared);
    const invalid = [
      ['--rules', 'XX-999'],
      ['--level', 'X'],
      ['--max-findings', '-1'],
      ['--max-findings', 'many'],
      ['--changed-since', 'HEAD', '--staged'],
      ['--as-of', '2026-01-01', '--target', 'main'],
      ['--as-of', 'yesterday'],
      ['--target', 'main'],
      ['--changed-since', '--bad'],
    ];
    for (const options of invalid) {
      const result = await runCli(['check', ...options, '--report', 'json'], dir);
      expect(result.exitCode).toBe(2);
      expect(result.report?.findings[0]?.rule).toBe('IN-006');
    }
  });

  it('reports a missing or invalid manifest', async () => {
    const missing = await runCli(
      ['check', '--report', 'json'],
      await treeDir(withFiles(shared, { 'aspec.yaml': null })),
    );
    expect(missing.exitCode).toBe(3);
    expect(missing.report?.findings[0]?.rule).toBe('RT-002');
    const invalid = await runCli(['check'], await treeDir(withFiles(shared, { 'aspec.yaml': 'format: 2\nname: x\n' })));
    expect(invalid.exitCode).toBe(2);
  });

  it('reports only findings in files changed since a commit, or reaching them', async () => {
    const repo = await gitSandbox();
    await repo.write(withFiles(shared, { 'schemas/Money.yaml': modelFile({ type: 'object', default: 1 }) }));
    await repo.commit('base');
    await repo.write({
      'types/OrderId.yaml': modelFile({ type: 'string', default: 1 }),
      'README.md': 'not in the tree',
    });
    const all = await runCli(['check', '--report', 'json'], repo.dir);
    // the uncommitted edit of the init commit's tree is also unrecorded (RV-016)
    expect(filesOf(all)).toEqual(['schemas/Money.yaml', 'types/OrderId.yaml', 'types/OrderId.yaml']);
    const scoped = await runCli(['check', '--changed-since', 'HEAD', '--report', 'json'], repo.dir);
    expect(filesOf(scoped)).toEqual(['types/OrderId.yaml', 'types/OrderId.yaml']);
    expect(dataOf(scoped)).toMatchObject({ changed: ['types/OrderId.yaml'], outOfScope: 1 });
    await repo.remove(['types/OrderId.yaml']);
    const removed = await runCli(['check', '--changed-since', 'HEAD', '--report', 'json'], repo.dir);
    expect(dataOf(removed)).toMatchObject({ changed: ['types/OrderId.yaml'] });
    // issues-06: the files referencing the deleted file keep their dangling-reference errors
    expect(removed.exitCode).toBe(1);
    // and the deletion itself is an unrecorded edit of the init commit's tree (issues-09, RV-016)
    expect(filesOf(removed)).toEqual(['api/orders/getOrder.yaml', 'schemas/Order.yaml', 'types/OrderId.yaml']);
    expect(removed.report?.findings.map((finding) => finding.rule)).toEqual(['RF-002', 'RF-002', 'RV-016']);
    const target = await runCli(['check', '--target', 'HEAD', '--report', 'json'], repo.dir);
    expect(target.report?.referenceDate).toEqual({ date: '2026-01-01T00:00:00.000Z', source: 'head' });
  });

  it('checks the index with --staged', async () => {
    const repo = await gitSandbox();
    await repo.write(shared);
    await repo.git(['add', '--all']);
    const unborn = await runCli(['check', '--staged', '--report', 'json'], repo.dir);
    expect(unborn.exitCode).toBe(0);
    const changed = dataOf(unborn)['changed'];
    expect(isJsonArray(changed) && changed.includes('openapi.yaml') && changed.includes('aspec.yaml')).toBe(true);
    await repo.commit('base');
    await repo.write({ 'types/OrderId.yaml': modelFile({ type: 'string', default: 1 }) });
    await repo.git(['add', 'types/OrderId.yaml']);
    await repo.write({ 'types/OrderStatus.yaml': modelFile({ type: 'string', default: 1 }) });
    const staged = await runCli(['check', '--staged', '--report', 'json'], repo.dir);
    expect(new Set(filesOf(staged))).toEqual(new Set(['types/OrderId.yaml']));
    expect(staged.report?.findings.map((finding) => finding.rule)).toContain('RV-016');
    expect(dataOf(staged)).toMatchObject({ changed: ['types/OrderId.yaml'] });
  });

  it('checks the index git gives the pre-commit hook of `git commit -a`', async () => {
    const repo = await gitSandbox();
    await repo.write(shared);
    await repo.commit('base');
    await repo.write({ 'schemas/Money.yaml': `${shared['schemas/Money.yaml'] ?? ''}garbage: [\n` });
    const next = join(repo.dir, '.git', 'index.lock');
    await repo.git(['read-tree', 'HEAD']);
    await runGit(repo, ['read-tree', 'HEAD'], { env: { GIT_INDEX_FILE: next } });
    await runGit(repo, ['add', 'schemas/Money.yaml'], { env: { GIT_INDEX_FILE: next } });
    const saved = process.env['GIT_INDEX_FILE'];
    process.env['GIT_INDEX_FILE'] = next;
    try {
      const hook = await runCli(['check', '--staged', '--report', 'json'], repo.dir);
      expect(hook.exitCode).not.toBe(0);
      expect(filesOf(hook)).toContain('schemas/Money.yaml');
    } finally {
      if (saved === undefined) delete process.env['GIT_INDEX_FILE'];
      else process.env['GIT_INDEX_FILE'] = saved;
    }
  });

  it('collects repeatable options and validates filters and selections', () => {
    expect(collect('a, b', ['x'])).toEqual(['x', 'a', 'b']);
    expect(collect('a,,b')).toEqual(['a', 'b']);
    expect(reportFilter({})).toEqual({});
    expect(reportFilter({ level: ['E'], file: ['a'], endpoint: ['b'], maxFindings: '3' })).toEqual({
      files: ['a'],
      endpoints: ['b'],
      levels: ['E'],
      maxFindings: 3,
    });
    expect(selectRules(cliRegistry(), [])).toBeUndefined();
    expect([...(selectRules(cliRegistry(), ['RF']) ?? [])]).toEqual(['RF-001', 'RF-002', 'RF-004', 'RF-005', 'RF-006']);
  });

  it('gives findings in endpoint files their endpoint context', async () => {
    const files = withFiles(shared, {
      'api/x/getX.yaml': endpointFile('GET /x', { responses: { '200': { description: 'x' } } }),
    });
    const result = await runCli(['check', '--report', 'json'], await treeDir(files));
    expect(result.report?.findings.map((f) => [f.rule, f.context?.endpoint])).toEqual([
      ['OA-012', 'getX'],
      ['OA-011', 'getX'],
      ['TR-016', undefined],
    ]);
  });
});
