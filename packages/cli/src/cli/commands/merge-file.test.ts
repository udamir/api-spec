import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox, type GitSandbox } from '../../../test/support/gitSandbox.ts';
import { runCli } from '../../../test/support/runCli.ts';
import { tempDir } from '../../../test/support/tempDir.ts';
import { ordersFiles } from '../../../test/support/tree.ts';
import { text } from '../../vcs/index.ts';

async function sides(dir: string, base: string, current: string, incoming: string): Promise<void> {
  await writeFile(join(dir, 'O'), base);
  await writeFile(join(dir, 'A'), current);
  await writeFile(join(dir, 'B'), incoming);
}

describe('aspec merge-file', () => {
  it('writes a clean merge to <current> and exits 0', async () => {
    const dir = (await tempDir()).path;
    await sides(dir, 'a: 1\nb: 1\n', 'a: 2\nb: 1\n', 'a: 1\nb: 2\n');
    const result = await runCli(['merge-file', 'O', 'A', 'B', 'x.yaml', '--report', 'json'], dir);
    expect(result.exitCode).toBe(0);
    expect(await readFile(join(dir, 'A'), 'utf8')).toBe('a: 2\nb: 2\n');
    expect(result.report?.data).toEqual({
      path: 'x.yaml',
      clean: true,
      kind: 'plain',
      operation: 'none',
      conflicts: 0,
    });
  });

  it('exits 1 with an MG finding per conflict at the marker region', async () => {
    const dir = (await tempDir()).path;
    await sides(dir, 'a: 1\n', 'a: 2\n', 'a: 3\n');
    const result = await runCli(['merge-file', 'O', 'A', 'B', 'x.yaml', '--marker-size', '9'], dir);
    expect(result.exitCode).toBe(1);
    expect(
      result.report?.findings.map((finding) => [
        finding.rule,
        finding.location.pointer,
        finding.location.range?.startLine,
      ]),
    ).toEqual([['MG-001', '/a', 1]]);
    expect(await readFile(join(dir, 'A'), 'utf8')).toContain(`${'<'.repeat(9)} current\n`);
    expect(result.stdout).toContain('E MG-001 x.yaml:1:1 /a');
  });

  it('exits 1 for a line merge with conflicts (MG-009) and 0 for an inner merge', async () => {
    const dir = (await tempDir()).path;
    await sides(dir, 'a: [\nb: 1\n', 'a: [\nb: 2\n', 'a: [\nb: 3\n');
    const fallback = await runCli(['merge-file', 'O', 'A', 'B'], dir);
    expect(fallback.exitCode).toBe(1);
    expect(fallback.report?.findings.map((finding) => [finding.rule, finding.message.template])).toEqual([
      ['MG-009', 'parse'],
    ]);
    await sides(dir, 'a: 1\n', 'a: 2\n', 'a: 3\n');
    const inner = await runCli(['merge-file', '--inner', 'O', 'A', 'B'], dir);
    expect(inner.exitCode).toBe(0);
    expect(await readFile(join(dir, 'A'), 'utf8')).toBe('a: 1\n');
  });

  it('exits 1 when an input is missing', async () => {
    const dir = (await tempDir()).path;
    const result = await runCli(['merge-file', 'O', 'A', 'B'], dir);
    expect(result.exitCode).toBe(1);
    expect(result.report?.findings.map((finding) => finding.message.template)).toEqual(['unreadable']);
  });
});

const MAIN = fileURLToPath(new URL('../main.ts', import.meta.url));

/** A repository whose `*.yaml` files merge with `aspec merge-file` run from source. */
async function drivenSandbox(): Promise<GitSandbox> {
  const sandbox = await gitSandbox();
  await sandbox.git(['config', 'merge.aspec.name', 'aspec semantic merge']);
  await sandbox.git(['config', 'merge.aspec.driver', `"${process.execPath}" "${MAIN}" merge-file %O %A %B %P`]);
  await sandbox.write({ '.gitattributes': '*.yaml merge=aspec\n', ...ordersFiles('shared') });
  await sandbox.commit('init');
  return sandbox;
}

const ORDER = 'schemas/Order.yaml';

/** An edit of the Order model: a maximum length for the customer name. */
function maxLength(value: number): (text: string) => string {
  const name = '        name:\n          type: string\n';
  return (yaml) => yaml.replace(name, `${name}          maxLength: ${value}\n`);
}

async function edit(sandbox: GitSandbox, path: string, change: (text: string) => string): Promise<void> {
  const before = await readFile(join(sandbox.dir, path), 'utf8');
  const after = change(before);
  expect(after).not.toBe(before);
  await sandbox.write({ [path]: after });
}

describe('git merge with the aspec driver (end to end)', () => {
  it('merges two new properties at the same place without a conflict', async () => {
    const sandbox = await drivenSandbox();
    await sandbox.branch('feature');
    await edit(sandbox, ORDER, (t) => t.replace('    note:\n', '    giftWrap:\n      type: boolean\n    note:\n'));
    await sandbox.commit('feature');
    await sandbox.checkout('main');
    await edit(sandbox, ORDER, (t) => t.replace('    note:\n', '    channel:\n      type: string\n    note:\n'));
    await sandbox.commit('main');
    const merge = await sandbox.git(['merge', '--no-edit', 'feature'], [1]);
    expect(merge.exitCode).toBe(0);
    const merged = await readFile(join(sandbox.dir, ORDER), 'utf8');
    expect(merged).toContain('    channel:\n      type: string\n    giftWrap:\n      type: boolean\n    note:\n');
    const state = await readFile(join(sandbox.dir, '.git', 'aspec', 'merge-state.json'), 'utf8');
    expect(state).toContain('"kind": "merge"');
    expect(state).toContain('"detail": "insertions-at-same-position"');
  });

  it('leaves a real conflict as markers around the smallest block; git sees a conflict', async () => {
    const sandbox = await drivenSandbox();
    await sandbox.branch('feature');
    await edit(sandbox, ORDER, (t) =>
      t.replace(
        '        name:\n          type: string\n',
        '        name:\n          type: string\n          maxLength: 64\n',
      ),
    );
    await sandbox.commit('feature');
    await sandbox.checkout('main');
    await edit(sandbox, ORDER, (t) =>
      t.replace(
        '        name:\n          type: string\n',
        '        name:\n          type: string\n          maxLength: 32\n',
      ),
    );
    await sandbox.commit('main');
    const merge = await sandbox.git(['merge', '--no-edit', 'feature'], [1]);
    expect(merge.exitCode).toBe(1);
    const merged = await readFile(join(sandbox.dir, ORDER), 'utf8');
    expect(merged).toContain(
      '<<<<<<< current\n          maxLength: 32\n||||||| base\n=======\n          maxLength: 64\n>>>>>>> incoming\n',
    );
    const status = text(await sandbox.git(['status', '--porcelain']));
    expect(status).toContain(`UU ${ORDER}`);
  });

  it('labels the replayed commit as current during a rebase', async () => {
    const sandbox = await drivenSandbox();
    await sandbox.branch('feature');
    await edit(sandbox, ORDER, maxLength(64));
    await sandbox.commit('feature');
    await sandbox.checkout('main');
    await edit(sandbox, ORDER, maxLength(32));
    await sandbox.commit('main');
    await sandbox.checkout('feature');
    const rebase = await sandbox.git(['rebase', 'main'], [1]);
    expect(rebase.exitCode).toBe(1);
    const merged = await readFile(join(sandbox.dir, ORDER), 'utf8');
    expect(merged).toContain(
      '<<<<<<< current\n          maxLength: 64\n||||||| base\n=======\n          maxLength: 32\n>>>>>>> incoming\n',
    );
    const state = await readFile(join(sandbox.dir, '.git', 'aspec', 'merge-state.json'), 'utf8');
    expect(state).toContain('"kind": "rebase"');
    await sandbox.git(['rebase', '--abort']);
  });
});
