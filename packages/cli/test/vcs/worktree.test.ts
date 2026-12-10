import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../support/gitSandbox.ts';
import { tempDir } from '../support/tempDir.ts';
import { AspecError } from '../../src/util/index.ts';
import {
  add,
  configGet,
  configSet,
  isWorkTree,
  lsIndex,
  parseStatus,
  repoRoot,
  statusPorcelain,
} from '../../src/vcs/index.ts';

describe('worktree', () => {
  it('discovers repositories', async () => {
    const repo = await gitSandbox();
    const outside = await tempDir();
    expect(await isWorkTree(repo)).toBe(true);
    expect(await isWorkTree({ cwd: outside.path })).toBe(false);
    await repo.write({ 'sub/x.txt': 'x' });
    expect(await repoRoot({ cwd: `${repo.dir}/sub` })).toBe(repo.dir);
    await repo.git(['init', '--quiet', '--bare', 'bare.git']);
    expect(await isWorkTree({ cwd: `${repo.dir}/bare.git` })).toBe(false);
  });

  it('stages any paths and reports status', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'a.txt': 'a', 'b.txt': 'b' });
    await repo.commit('init');
    await repo.write({ 'a.txt': 'changed', 'new file.txt': 'n', '-dash.txt': 'd' });
    await add(repo, []);
    await add(repo, ['-dash.txt']);
    await repo.git(['mv', 'b.txt', 'c.txt']);
    const status = await statusPorcelain(repo);
    expect(status).toEqual([
      { index: 'A', worktree: ' ', path: '-dash.txt' },
      { index: ' ', worktree: 'M', path: 'a.txt' },
      { index: 'R', worktree: ' ', path: 'c.txt', from: 'b.txt' },
      { index: '?', worktree: '?', path: 'new file.txt' },
    ]);
    expect((await lsIndex(repo)).map((entry) => entry.path)).toContain('-dash.txt');
  });

  it('parses truncated rename records', () => {
    expect(parseStatus(['C  x'])).toEqual([{ index: 'C', worktree: ' ', path: 'x', from: '' }]);
  });
});

describe('config', () => {
  it('reads and writes repository configuration', async () => {
    const repo = await gitSandbox();
    expect(await configGet(repo, 'merge.aspec.driver')).toBeUndefined();
    await configSet(repo, 'merge.aspec.driver', 'aspec merge-file %O %A %B %P');
    expect(await configGet(repo, 'merge.aspec.driver')).toBe('aspec merge-file %O %A %B %P');
  });

  it('refuses malformed keys', async () => {
    const repo = await gitSandbox();
    await expect(configGet(repo, '--global')).rejects.toBeInstanceOf(AspecError);
    await expect(configSet(repo, 'nosection', 'x')).rejects.toBeInstanceOf(AspecError);
  });
});
