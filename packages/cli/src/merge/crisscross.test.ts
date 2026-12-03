/**
 * A criss-cross merge end to end (AD §12.5 "inner driver"): two branches that merged each other have two merge bases,
 * so git's recursive strategy first merges the bases into a virtual ancestor, through `merge.aspec.recursive` = the
 * inner driver (`aspec merge-file --inner`: no markers, an unresolvable node keeps its base value), then merges the tips
 * against it with the outer driver. The driver configuration is the one `aspec git install` writes, the inner driver
 * wrapped to log its runs.
 */
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox, type GitSandbox } from '../../test/support/gitSandbox.ts';
import { tempDir } from '../../test/support/tempDir.ts';
import { ordersFiles } from '../../test/support/tree.ts';
import { installGit } from '../init/index.ts';
import { text } from '../vcs/index.ts';

const MAIN = fileURLToPath(new URL('../cli/main.ts', import.meta.url));
const ORDER = 'schemas/Order.yaml';
const NAME = '        name:\n          type: string\n';

async function edit(sandbox: GitSandbox, change: (text: string) => string): Promise<void> {
  const before = await readFile(join(sandbox.dir, ORDER), 'utf8');
  const after = change(before);
  expect(after).not.toBe(before);
  await sandbox.write({ [ORDER]: after });
}

const nameLength = (value: number) => (yaml: string) => yaml.replace(NAME, `${NAME}          maxLength: ${value}\n`);

/** Installs the driver as `aspec git install` does; the inner driver logs the path of every file it merges. */
async function installed(sandbox: GitSandbox): Promise<string> {
  await installGit({ cwd: sandbox.dir, command: { runtime: process.execPath, script: MAIN }, hook: false });
  const log = join((await tempDir()).path, 'inner.log');
  const script = join(sandbox.dir, '.git', 'aspec', 'inner-logged.sh');
  const wrapper = join(sandbox.dir, '.git', 'aspec', 'merge-driver.sh');
  await writeFile(script, `#!/bin/sh\necho "$4" >> '${log}'\nASPEC_MERGE_INNER=1 exec '${wrapper}' "$@"\n`);
  await chmod(script, 0o755);
  await sandbox.git(['config', 'merge.aspec-inner.driver', `'${script}' %O %A %B %P`]);
  await writeFile(log, '');
  return log;
}

/** Merges `branch` into the current branch; a conflict on the Order model is resolved with `side`'s text. */
async function mergeResolved(sandbox: GitSandbox, branch: string, side: '--ours' | '--theirs'): Promise<void> {
  const merge = await sandbox.git(['merge', '--no-edit', branch], [1]);
  expect(merge.exitCode).toBe(1);
  await sandbox.git(['checkout', side, '--', ORDER]);
  await sandbox.commit(`merge ${branch}`);
}

describe('criss-cross merge through the inner driver (AD §12.5)', () => {
  it('merges the two merge bases without markers, then the tips cleanly', async () => {
    const sandbox = await gitSandbox();
    await sandbox.write({ '.gitattributes': '*.yaml merge=aspec\n', ...ordersFiles('shared') });
    await sandbox.commit('init');
    const log = await installed(sandbox);
    // the two merge bases set the customer name's maximum length differently
    await sandbox.branch('x');
    await edit(sandbox, nameLength(64));
    const x1 = await sandbox.commit('x: 64');
    await sandbox.checkout('main');
    await edit(sandbox, nameLength(32));
    const m1 = await sandbox.commit('main: 32');
    // both sides merge each other and decide for 32 (criss-cross)
    await mergeResolved(sandbox, 'x', '--ours');
    await sandbox.checkout('x');
    await mergeResolved(sandbox, m1, '--theirs');
    // then each side changes another node of the same file
    await edit(sandbox, (yaml) => yaml.replace('          format: email\n', '          format: idn-email\n'));
    await sandbox.commit('x: email');
    await sandbox.checkout('main');
    await edit(sandbox, (yaml) => yaml.replace('        - Leave at the door\n', '        - Ring twice\n'));
    await sandbox.commit('main: note');
    const bases = text(await sandbox.git(['merge-base', '--all', 'main', 'x']))
      .trim()
      .split('\n')
      .sort();
    expect(bases).toEqual([m1, x1].sort());
    const merge = await sandbox.git(['merge', '--no-edit', '-s', 'recursive', 'x'], [1]);
    expect(merge.exitCode, text(merge)).toBe(0);
    expect((await readFile(log, 'utf8')).split('\n')).toContain(ORDER);
    const merged = await readFile(join(sandbox.dir, ORDER), 'utf8');
    expect(merged).toContain(`${NAME}          maxLength: 32\n`);
    expect(merged).toContain('format: idn-email');
    expect(merged).toContain('- Ring twice');
    expect(merged).not.toContain('<<<<<<<');
    // the outer driver got a virtual ancestor that parses: a semantic merge, no line-merge fallback
    const state = await readFile(join(sandbox.dir, '.git', 'aspec', 'merge-state.json'), 'utf8');
    expect(state).toContain('"kind": "merge"');
    expect(state).not.toContain('"fallback"');
  });
});
