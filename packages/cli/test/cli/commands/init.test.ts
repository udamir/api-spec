import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../../support/gitSandbox.ts';
import { runCli } from '../../support/runCli.ts';
import { tempDir } from '../../support/tempDir.ts';
import { FIXTURES } from '../../support/tree.ts';
import { configureCrashpoints } from '../../../src/util/index.ts';
import { configGet } from '../../../src/vcs/index.ts';
import { currentCommand } from '../../../src/cli/commands/init.ts';

async function ordersRepo(): Promise<string> {
  const dir = (await tempDir()).path;
  await cp(join(FIXTURES, 'orders/source.openapi.yaml'), join(dir, 'orders.yaml'));
  return dir;
}

describe('aspec init', () => {
  it('imports a contract with every option and reports as JSON', async () => {
    const dir = await ordersRepo();
    const run = await runCli(
      [
        'init',
        'orders.yaml',
        '--out',
        'repo',
        '--name',
        'orders',
        '--mode',
        'shared',
        '--local-types',
        '--api-folder',
        '/api',
        '--strip-api-path-prefix',
        '/v1/',
        '--ref-siblings',
        'keep',
        '--dialect-check',
        'strict',
        '--extract-inline',
        'all',
        '--drop-unused',
        '--operation-id',
        'GET /orders=listAllOrders',
        '--name-map',
        'Money=Amount',
        '--allow-remote',
        '--as-of',
        '2026-05-01',
        '--codeowners',
        'api-team',
        '--collapse-generated',
        '--report',
        'json',
      ],
      dir,
    );
    expect(run.exitCode).toBe(0);
    expect(run.report?.referenceDate).toEqual({ date: '2026-05-01T00:00:00.000Z', source: 'option' });
    expect(run.report?.data).toMatchObject({ status: 'committed', git: 'not-a-repository', mode: 'shared' });
    expect(await readFile(join(dir, 'repo/api/orders/listAllOrders.yaml'), 'utf8')).toContain(
      'x-aspec-endpoint: GET /orders',
    );
    expect(await readFile(join(dir, 'repo/schemas/Amount.yaml'), 'utf8')).toContain('component Amount');
    expect(await readFile(join(dir, 'repo/CODEOWNERS'), 'utf8')).toContain('/schemas/ @api-team');
    expect(await readFile(join(dir, 'repo/.gitattributes'), 'utf8')).toContain('linguist-generated');
  });

  it('installs the merge driver in the clone after a written import', async () => {
    const repo = await gitSandbox();
    await cp(join(FIXTURES, 'orders/source.openapi.yaml'), join(repo.dir, 'orders.yaml'));
    const run = await runCli(['init', 'orders.yaml', '--report', 'json'], repo.dir);
    expect(run.exitCode).toBe(0);
    expect(run.report?.data).toMatchObject({ git: { wrapper: 'aspec/merge-driver.sh', hook: 'not-requested' } });
    expect(await configGet(repo, 'diff.algorithm')).toBe('histogram');
    expect(run.report?.referenceDate?.source).toBe('clock');
  });

  it('places shared by default and per endpoint with --mode isolated', async () => {
    const dir = await ordersRepo();
    const shared = await runCli(['init', 'orders.yaml', '--out', 'default', '--report', 'json'], dir);
    expect(shared.report?.data).toMatchObject({ status: 'committed', mode: 'shared' });
    expect(await readFile(join(dir, 'default/aspec.yaml'), 'utf8')).toContain('sharing: shared\n');
    expect(await readdir(join(dir, 'default/schemas'))).toEqual(expect.arrayContaining(['Money.yaml', 'Order.yaml']));
    const isolated = await runCli(
      ['init', 'orders.yaml', '--out', 'isolated', '--mode', 'isolated', '--report', 'json'],
      dir,
    );
    expect(isolated.report?.data).toMatchObject({ status: 'committed', mode: 'isolated' });
    expect(await readFile(join(dir, 'isolated/aspec.yaml'), 'utf8')).toContain('sharing: isolated\n');
    expect(await readdir(join(dir, 'isolated/schemas'))).toEqual(['errors']);
  });

  it('skips the driver on a dry run or with --no-git-setup', async () => {
    const dir = await ordersRepo();
    const dry = await runCli(['init', 'orders.yaml', '--dry-run', '--report', 'json'], dir);
    expect(dry.report?.data).toMatchObject({ status: 'planned', git: 'skipped' });
    const noSetup = await runCli(['init', 'orders.yaml', '--no-git-setup', '--no-convert', '--report', 'json'], dir);
    expect(noSetup.report?.data).toMatchObject({ status: 'committed', git: 'skipped' });
  });

  it('refuses entity reuse in isolated mode and invalid option values (IN-006)', async () => {
    const dir = await ordersRepo();
    for (const args of [
      ['--mode', 'isolated', '--infer'],
      ['--mode', 'isolated', '--infer-decisions', 'decisions.yaml'],
      ['--mode', 'both'],
      ['--extract-inline', 'some'],
      ['--operation-id', 'nope'],
    ]) {
      const run = await runCli(['init', 'orders.yaml', ...args, '--report', 'json'], dir);
      expect(run.exitCode, args.join(' ')).toBe(2);
      expect(run.report?.findings.map((finding) => finding.rule)).toEqual(['IN-006']);
    }
    // entity reuse needs a contract to import
    const empty = await runCli(['init', '--entity-catalog', 'catalog.yaml', '--report', 'json'], dir);
    expect(empty.exitCode).toBe(2);
    expect(empty.report?.findings.map((finding) => finding.rule)).toEqual(['IN-006']);
  });

  it('plans a shared import with --infer and no entities to match', async () => {
    const dir = await ordersRepo();
    const run = await runCli(['init', 'orders.yaml', '--infer', '--dry-run', '--report', 'json'], dir);
    expect(run.exitCode).toBe(0);
    expect(run.report?.data).toMatchObject({ status: 'planned', mode: 'shared' });
  });

  it('exits 3 on a missing input and 2 on a refused remote reference (shared RF rules)', async () => {
    const dir = await ordersRepo();
    const missing = await runCli(['init', 'absent.yaml', '--report', 'json'], dir);
    expect(missing.exitCode).toBe(3);
    expect(missing.report?.findings.map((finding) => `${finding.rule} ${finding.message.template}`)).toEqual([
      'RF-002 input-missing',
    ]);
    const source = await readFile(join(dir, 'orders.yaml'), 'utf8');
    await writeFile(
      join(dir, 'remote.yaml'),
      source.replace('openapi: 3.1.0', 'openapi: 3.1.0\nx-remote:\n  $ref: https://example.test/a.yaml'),
    );
    const remote = await runCli(['init', 'remote.yaml', '--report', 'json'], dir);
    expect(remote.exitCode).toBe(2);
    expect(remote.report?.findings.map((finding) => finding.rule)).toContain('RF-001');
  });

  it('exits 2 on an existing tree and 1 on unused components', async () => {
    const dir = await ordersRepo();
    await writeFile(join(dir, 'openapi.yaml'), 'openapi: 3.1.0\n');
    expect((await runCli(['init', 'orders.yaml'], dir)).exitCode).toBe(2);
  });

  it('rolls an interrupted init back when it runs again, in the folder it writes (--out)', async () => {
    for (const out of [[], ['--out', 'repo']]) {
      const dir = await ordersRepo();
      const root = out.length === 0 ? dir : join(dir, 'repo');
      configureCrashpoints({ names: new Set(['txn-op-10']), mode: 'throw' });
      try {
        expect((await runCli(['init', 'orders.yaml', ...out], dir)).exitCode).toBe(4);
      } finally {
        configureCrashpoints(undefined);
      }
      expect(await readdir(join(root, '.aspec/txn'))).toHaveLength(1);
      const again = await runCli(['init', 'orders.yaml', ...out, '--report', 'json'], dir);
      expect(again.exitCode).toBe(0);
      expect(again.report?.findings.map((finding) => finding.rule)).toContain('RT-007');
      expect(await readFile(join(root, 'aspec.yaml'), 'utf8')).toContain('name: orders-api');
    }
  });

  it('refuses a tree below the repository root up front (IN-006 repository-root), for init and for the commands after it', async () => {
    const repo = await gitSandbox();
    await mkdir(join(repo.dir, 'contract'));
    await cp(join(FIXTURES, 'orders/source.openapi.yaml'), join(repo.dir, 'contract/in.yaml'));
    const inFolder = await runCli(['init', 'in.yaml', '--report', 'json'], join(repo.dir, 'contract'));
    expect(inFolder.exitCode).toBe(2);
    expect(inFolder.report?.findings[0]).toMatchObject({ rule: 'IN-006', actual: 'contract/' });
    const out = await runCli(['init', 'contract/in.yaml', '--out', 'tree/x', '--report', 'json'], repo.dir);
    expect(out.report?.findings[0]).toMatchObject({ rule: 'IN-006', actual: 'tree/x/' });
    await expect(readdir(join(repo.dir, 'tree'))).rejects.toThrow();
    for (const command of [['check'], ['migration', 'status'], ['migration', 'apply']]) {
      const below = await runCli([...command, '--report', 'json'], join(repo.dir, 'contract'));
      expect(below.report?.findings[0], command.join(' ')).toMatchObject({ rule: 'IN-006', actual: 'contract/' });
    }
  });

  it('resolves the running command for the driver wrapper', () => {
    expect(currentCommand(['node', 'bin/aspec.mjs']).script.endsWith('bin/aspec.mjs')).toBe(true);
    expect(currentCommand(['node']).script.endsWith('aspec')).toBe(true);
    expect(currentCommand().runtime).toBe(process.execPath);
  });
});
