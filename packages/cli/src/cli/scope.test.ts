/**
 * The first release's scope (packages/cli/CLAUDE.md): commands and options outside it are refused with IN-006 (exit 2)
 * instead of misbehaving, and so are a manifest setting it does not implement and a run below the repository root of a
 * command that reads revisions by repository path.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../../test/support/gitSandbox.ts';
import { treeDir } from '../../test/support/lint.ts';
import { runCli } from '../../test/support/runCli.ts';
import { tempDir } from '../../test/support/tempDir.ts';
import { ordersFiles } from '../../test/support/tree.ts';
import { requireRepositoryRoot } from './root.ts';

const OUT_OF_SCOPE: readonly (readonly string[])[] = [
  ['merge', 'feature'],
  ['merge', 'resolve', 'x'],
  ['patch', 'p.json', '--plan'],
  ['impact', 'schemas/Order.yaml'],
  ['migrate', 'version-endpoint', 'GET /orders'],
  ['locate', 'GET /orders', '/x'],
  ['explain', 'LB-1#0'],
  ['infer'],
  ['init', 'in.yaml', '--infer'],
  ['init', 'in.yaml', '--names', 'names.yaml'],
  ['check', '--engine', 'spectral'],
  ['bundle', '--refs', 'inline'],
  ['bundle', '--dialect', 'source'],
];

describe('out-of-scope commands and options', () => {
  for (const args of OUT_OF_SCOPE)
    it(`refuses aspec ${args.join(' ')} with IN-006`, async () => {
      const dir = await treeDir({ ...ordersFiles('shared') });
      const run = await runCli([...args, '--report', 'json'], dir);
      expect(run.exitCode).toBe(2);
      expect(run.report?.findings.map((finding) => finding.rule)).toEqual(['IN-006']);
    });

  it('refuses bundle.dialect: source in the manifest (IN-006 not-available at the value)', async () => {
    const files = ordersFiles('shared');
    const manifest = `${files['aspec.yaml'] ?? ''}bundle:\n  dialect: source\n`;
    const dir = await treeDir({ ...files, 'aspec.yaml': manifest });
    const run = await runCli(['bundle', '--report', 'json'], dir);
    expect(run.exitCode).toBe(2);
    expect(run.report?.findings[0]).toMatchObject({
      rule: 'IN-006',
      message: { template: 'not-available' },
      location: { file: 'aspec.yaml', pointer: '/bundle/dialect' },
    });
  });

  it('requires nothing of a directory outside a repository', async () => {
    await expect(requireRepositoryRoot((await tempDir()).path)).resolves.toBeUndefined();
  });

  it('refuses diff and changelog below the repository root (IN-006 repository-root)', async () => {
    const repo = await gitSandbox();
    await repo.write({ ...ordersFiles('shared') });
    await repo.commit('init');
    const sub = join(repo.dir, 'sub');
    await mkdir(sub);
    await writeFile(join(sub, 'x.txt'), 'x\n');
    for (const args of [['diff', '--base', 'HEAD'], ['changelog']]) {
      const below = await runCli([...args, '--report', 'json'], sub);
      expect([below.exitCode, below.report?.findings[0]?.message.template]).toEqual([2, 'repository-root']);
      expect(below.report?.findings[0]?.actual).toBe('sub/');
      expect((await runCli([...args, '--report', 'json'], repo.dir)).exitCode).toBe(0);
    }
  });
});
