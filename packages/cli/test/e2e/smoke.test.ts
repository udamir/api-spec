/**
 * End-to-end smoke of the built CLI (`node dist/aspec.mjs`): the AD §8.5 orders contract imported in both sharing
 * modes into a git repository, then `check`, `bundle --verify`, `git install`, `git doctor`, and a real `git merge`
 * through the installed merge driver.
 */
import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { ensureBuilt, runBuilt } from '../support/builtCli.ts';
import { gitSandbox, type GitSandbox } from '../support/gitSandbox.ts';
import { FIXTURES, ordersFiles, type SharingMode } from '../support/tree.ts';

const MODES: readonly SharingMode[] = ['shared', 'isolated'];

async function importedOrders(mode: SharingMode): Promise<GitSandbox> {
  const repo = await gitSandbox();
  await mkdir(join(repo.dir, 'contracts'));
  await copyFile(join(FIXTURES, 'orders/source.openapi.yaml'), join(repo.dir, 'contracts/orders.yaml'));
  const init = await runBuilt(
    ['init', 'contracts/orders.yaml', '--name', 'orders', '--mode', mode, '--report', 'json'],
    repo.dir,
  );
  expect(init.exitCode, init.stderr).toBe(0);
  expect(init.report?.data).toMatchObject({ status: 'committed', git: { wrapper: 'aspec/merge-driver.sh' } });
  return repo;
}

/** Adds a property to the root object of `schemas/Order.yaml` after `total`. */
function withProperty(text: string, name: string, type: string): string {
  const anchor = '    total:\n      $ref: ./Money.yaml#/v1.0\n';
  expect(text).toContain(anchor);
  return text.replace(anchor, `${anchor}    ${name}:\n      type: ${type}\n`);
}

describe('the built CLI on the AD §8.5 orders contract', () => {
  beforeAll(() => {
    ensureBuilt();
  });

  for (const mode of MODES) {
    it(`imports, checks, bundles and sets up git in ${mode} mode`, async () => {
      const repo = await importedOrders(mode);
      for (const [path, text] of Object.entries(ordersFiles(mode)))
        expect(await readFile(join(repo.dir, path), 'utf8'), path).toBe(text);

      const again = await runBuilt(['init', 'contracts/orders.yaml', '--mode', mode, '--report', 'json'], repo.dir);
      expect(again.exitCode).toBe(2);
      expect(again.report?.findings.map((finding) => finding.rule)).toEqual(['IT-006']);

      const check = await runBuilt(['check', '--report', 'json'], repo.dir);
      expect([check.exitCode, check.report?.counts.total]).toEqual([0, 0]);

      const bundle = await runBuilt(
        ['bundle', '--out-dir', 'dist', '--verify', '--sourcemap', '--report', 'json'],
        repo.dir,
      );
      expect(bundle.exitCode, bundle.stdout).toBe(0);
      expect(bundle.report?.coverage.find((entry) => entry.stage === 'check/composition')?.state).toBe('completed');
      expect((await readdir(join(repo.dir, 'dist'))).sort()).toEqual([
        'bundle.json',
        'orders.generator.map.json',
        'orders.generator.yaml',
        'orders.map.json',
        'orders.yaml',
      ]);
      for (const output of ['orders.yaml', 'orders.generator.yaml'])
        expect(await readFile(join(repo.dir, 'dist', output), 'utf8')).not.toMatch(/^\s*\S+: [&*]\w/m);

      expect((await runBuilt(['git', 'install'], repo.dir)).exitCode).toBe(0);
      const doctor = await runBuilt(['git', 'doctor', '--report', 'json'], repo.dir);
      expect([doctor.exitCode, doctor.report?.data]).toMatchObject([0, { attributes: 'ok', test: 'merged' }]);
    });
  }

  it('merges concurrent edits of one model file through the installed driver', async () => {
    const repo = await importedOrders('shared');
    await repo.commit('import');
    const model = await readFile(join(repo.dir, 'schemas/Order.yaml'), 'utf8');
    await repo.branch('priority');
    await repo.write({ 'schemas/Order.yaml': withProperty(model, 'priority', 'integer') });
    await repo.commit('priority');
    await repo.branch('channel', 'main');
    await repo.write({ 'schemas/Order.yaml': withProperty(model, 'channel', 'string') });
    await repo.commit('channel');
    await repo.merge('priority');
    const merged = await readFile(join(repo.dir, 'schemas/Order.yaml'), 'utf8');
    expect(merged).toContain('    channel:\n      type: string\n    priority:\n      type: integer\n');
    const check = await runBuilt(['check', '--report', 'json'], repo.dir);
    // The edits were committed without a migration: only recorded-change verification (RV-016) objects.
    expect(new Set(check.report?.findings.map((finding) => finding.rule))).toEqual(new Set(['RV-016']));
  });
});
