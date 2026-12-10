import { execFileSync } from 'node:child_process';
import { access, chmod, constants, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../support/gitSandbox.ts';
import { tempDir } from '../support/tempDir.ts';
import { configGet } from '../../src/vcs/index.ts';
import {
  CUSTOM_DRIVER,
  DRIVER_DESCRIPTION,
  doctorGit,
  driverTest,
  hookScript,
  installGit,
  wrapperScript,
  type AspecCommand,
} from '../../src/init/git.ts';
import { attributeLines } from '../../src/init/setup.ts';

const LAYOUT = { apiFolder: 'api', stripApiPathPrefix: '' };
const layoutOf = (): Promise<typeof LAYOUT> => Promise.resolve(LAYOUT);

async function command(exitCode?: number): Promise<AspecCommand> {
  const dir = (await tempDir()).path;
  const script = join(dir, 'aspec.mjs');
  if (exitCode !== undefined) await writeFile(script, `process.exit(${exitCode});\n`);
  return { runtime: process.execPath, script };
}

describe('scripts', () => {
  it('quotes the runtime and the script and falls back to git merge-file', () => {
    const wrapper = wrapperScript({ runtime: "/n o'de", script: '/s.mjs' });
    expect(wrapper).toContain(`ASPEC_RUNTIME='/n o'\\''de'`);
    expect(wrapper).toContain('exec "$ASPEC_RUNTIME" "$ASPEC_SCRIPT" merge-file "$1" "$2" "$3" "$4" $ASPEC_INNER');
    expect(wrapper).toContain('exec git merge-file -L ours -L base -L theirs "$2" "$1" "$3"');
    expect(hookScript({ runtime: '/node', script: '/s.mjs' })).toContain("exec '/node' '/s.mjs' check --staged");
  });
});

describe('the wrapper', () => {
  it('passes --inner to merge-file only when the inner driver runs it', async () => {
    const dir = (await tempDir()).path;
    const script = join(dir, 'aspec.mjs');
    await writeFile(script, 'process.stdout.write(JSON.stringify(process.argv.slice(2)));\n');
    const wrapper = join(dir, 'driver.sh');
    await writeFile(wrapper, wrapperScript({ runtime: process.execPath, script }));
    await chmod(wrapper, 0o755);
    const run = (env: NodeJS.ProcessEnv): string =>
      execFileSync(wrapper, ['O', 'A', 'B', 'p.yaml'], { env: { ...process.env, ...env }, encoding: 'utf8' });
    expect(JSON.parse(run({ ASPEC_MERGE_INNER: '' }))).toEqual(['merge-file', 'O', 'A', 'B', 'p.yaml']);
    expect(JSON.parse(run({ ASPEC_MERGE_INNER: '1' }))).toEqual(['merge-file', 'O', 'A', 'B', 'p.yaml', '--inner']);
  });
});

describe('git install', () => {
  it('writes the driver wrapper and the configuration, and the hook on request', async () => {
    const repo = await gitSandbox();
    const result = await installGit({ cwd: repo.dir, command: await command(), hook: true });
    expect(result['hook']).toBe('installed');
    const wrapper = join(repo.dir, '.git/aspec/merge-driver.sh');
    await access(wrapper, constants.X_OK);
    expect(await configGet(repo, 'merge.aspec.driver')).toBe(`'${wrapper}' %O %A %B %P`);
    expect(await configGet(repo, 'merge.aspec.recursive')).toBe('aspec-inner');
    expect(await configGet(repo, 'merge.aspec-inner.driver')).toBe(`ASPEC_MERGE_INNER=1 '${wrapper}' %O %A %B %P`);
    expect(await configGet(repo, 'merge.directoryRenames')).toBe('true');
    expect(await configGet(repo, 'diff.algorithm')).toBe('histogram');
    expect((await stat(join(repo.dir, '.git/hooks/pre-commit'))).mode & 0o111).not.toBe(0);
    const again = await installGit({ cwd: repo.dir, command: await command(), hook: true });
    expect(again['hook']).toBe('installed');
    expect(again['rerere']).toBeUndefined();
    expect(await configGet(repo, 'rerere.enabled')).toBeUndefined();
    const rerere = await installGit({ cwd: repo.dir, command: await command(), hook: false, rerere: true });
    expect(rerere['rerere']).toBe('enabled');
    expect(await configGet(repo, 'rerere.enabled')).toBe('true');
  });

  it('keeps a pre-commit hook it cannot read, and reports it (code-005)', async () => {
    const repo = await gitSandbox();
    const hook = join(repo.dir, '.git/hooks/pre-commit');
    await writeFile(hook, '#!/bin/sh\necho mine\n');
    await chmod(hook, 0o200);
    try {
      const result = await installGit({ cwd: repo.dir, command: await command(), hook: true });
      expect(result['hook']).toBe('kept-unreadable');
    } finally {
      await chmod(hook, 0o644);
    }
    expect(await readFile(hook, 'utf8')).toBe('#!/bin/sh\necho mine\n');
  });

  it('keeps a foreign pre-commit hook and refuses outside a repository', async () => {
    const repo = await gitSandbox();
    await writeFile(join(repo.dir, '.git/hooks/pre-commit'), '#!/bin/sh\necho mine\n');
    const result = await installGit({ cwd: repo.dir, command: await command(), hook: true });
    expect(result['hook']).toBe('kept-existing');
    expect(await readFile(join(repo.dir, '.git/hooks/pre-commit'), 'utf8')).toContain('echo mine');
    const plain = (await tempDir()).path;
    await expect(installGit({ cwd: plain, command: await command(), hook: false })).rejects.toMatchObject({
      seed: { rule: 'RT-002', template: 'not-a-repository' },
    });
  });
});

describe('no machine paths in reports', () => {
  it('describes the driver by a stable text in install and doctor data; git config keeps the absolute path', async () => {
    const repo = await gitSandbox();
    await writeFile(join(repo.dir, '.gitattributes'), `${attributeLines(LAYOUT, false).join('\n')}\n`);
    const installed = await installGit({ cwd: repo.dir, command: await command(), hook: false });
    expect(JSON.stringify(installed)).not.toContain(repo.dir);
    expect(installed['config']).toMatchObject({
      'merge.aspec.driver': `${DRIVER_DESCRIPTION} %O %A %B %P`,
      'merge.aspec-inner.driver': `ASPEC_MERGE_INNER=1 ${DRIVER_DESCRIPTION} %O %A %B %P`,
    });
    expect(await configGet(repo, 'merge.aspec.driver')).toContain(repo.dir);
    const doctor = await doctorGit(repo.dir, layoutOf);
    expect(JSON.stringify(doctor)).not.toContain(repo.dir);
    expect(doctor.data['driver']).toBe(`${DRIVER_DESCRIPTION} %O %A %B %P`);
  });

  it('describes a driver configured by hand as a custom command, also in IN-007', async () => {
    const repo = await gitSandbox();
    await repo.git(['config', 'merge.aspec.driver', `'${repo.dir}/merge.sh' %O %A %B %P`]);
    const doctor = await doctorGit(repo.dir, layoutOf);
    expect(JSON.stringify(doctor)).not.toContain(repo.dir);
    expect(doctor.data['driver']).toBe(CUSTOM_DRIVER);
    expect(doctor.findings.find((finding) => finding.message.template === 'driver-failed')?.actual).toBe(CUSTOM_DRIVER);
  });
});

describe('git doctor', () => {
  it('reports missing attributes and a missing driver', async () => {
    const repo = await gitSandbox();
    const result = await doctorGit(repo.dir, layoutOf);
    expect(result.findings.map((finding) => finding.message.template)).toEqual(['attributes', 'driver-missing']);
    expect(result.data).toMatchObject({ attributes: 'missing', driver: null, test: 'skipped' });
    await expect(doctorGit((await tempDir()).path, layoutOf)).rejects.toMatchObject({ seed: { rule: 'RT-002' } });
  });

  it('runs the installed driver on a fixture: the wrapper falls back to git merge-file', async () => {
    const repo = await gitSandbox();
    await writeFile(join(repo.dir, '.gitattributes'), `${attributeLines(LAYOUT, false).join('\n')}\n`);
    await installGit({ cwd: repo.dir, command: await command(), hook: false });
    const result = await doctorGit(repo.dir, layoutOf);
    expect(result.findings).toEqual([]);
    expect(result.data).toMatchObject({
      attributes: 'ok',
      test: 'merged',
      settings: { directoryRenames: 'true', diffAlgorithm: 'histogram', recursive: 'aspec-inner' },
    });
  });

  it('passes with the real aspec merge-file driver', async () => {
    const main = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));
    expect(await driverTest(`"${process.execPath}" "${main}" merge-file %O %A %B %P`)).toBe('merged');
  });

  it('reports a driver that does not merge (IN-007)', async () => {
    const repo = await gitSandbox();
    await installGit({ cwd: repo.dir, command: await command(1), hook: false });
    const result = await doctorGit(repo.dir, layoutOf);
    expect(result.findings.map((finding) => finding.message.template)).toEqual(['attributes', 'driver-failed']);
    expect(await driverTest('true')).toBe('failed');
  });
});
