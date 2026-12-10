import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../../support/gitSandbox.ts';
import { runCli } from '../../support/runCli.ts';
import { tempDir } from '../../support/tempDir.ts';
import { DEFAULT_LAYOUT } from '../../../src/layout/index.ts';
import { layoutAt } from '../../../src/cli/commands/git.ts';

describe('aspec git install and doctor', () => {
  it('installs the driver and the hook, then the doctor finds only the missing attributes', async () => {
    const repo = await gitSandbox();
    const install = await runCli(['git', 'install', '--hook', '--report', 'json'], repo.dir);
    expect(install.exitCode).toBe(0);
    expect(install.report?.data).toMatchObject({ hook: 'installed' });
    const rerere = await runCli(['git', 'install', '--rerere', '--report', 'json'], repo.dir);
    expect(rerere.report?.data).toMatchObject({ hook: 'not-requested', rerere: 'enabled' });
    await mkdir(join(repo.dir, 'sub'));
    const doctor = await runCli(['git', 'doctor', '--report', 'json'], join(repo.dir, 'sub'));
    expect(doctor.exitCode).toBe(1);
    expect(doctor.report?.findings.map((finding) => `${finding.rule} ${finding.message.template}`)).toContain(
      'IN-007 attributes',
    );
    const plain = (await tempDir()).path;
    expect((await runCli(['git', 'install'], plain)).exitCode).toBe(3);
  });

  it('reads the endpoint folder from a valid manifest', async () => {
    const dir = (await tempDir()).path;
    expect(await layoutAt(dir)).toEqual(DEFAULT_LAYOUT);
    await writeFile(join(dir, 'aspec.yaml'), 'format: 1\nname: a\napiFolder: /endpoints\n');
    expect(await layoutAt(dir)).toEqual({ apiFolder: 'endpoints', stripApiPathPrefix: '' });
    await writeFile(join(dir, 'aspec.yaml'), 'format: 2\n');
    expect(await layoutAt(dir)).toEqual(DEFAULT_LAYOUT);
  });
});
