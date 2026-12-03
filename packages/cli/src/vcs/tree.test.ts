import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../../test/support/gitSandbox.ts';
import { tempDir } from '../../test/support/tempDir.ts';
import {
  diffNameStatus,
  lsIndex,
  lsTree,
  parseIndexRecord,
  parseNameStatus,
  parseTreeRecord,
  readFileAt,
  runGit,
} from './index.ts';

describe('lsTree / readFileAt', () => {
  it('lists blobs recursively and reads them at a revision', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'a b.txt': 'A', 'dir/ü.txt': 'U' });
    const first = await repo.commit('first');
    await repo.write({ 'a b.txt': 'A2' });
    await repo.commit('second');
    const entries = await lsTree(repo, first);
    expect(entries.map((entry) => [entry.path, entry.type, entry.mode])).toEqual([
      ['a b.txt', 'blob', '100644'],
      ['dir/ü.txt', 'blob', '100644'],
    ]);
    expect(new TextDecoder().decode(await readFileAt(repo, first, 'a b.txt'))).toBe('A');
    expect(new TextDecoder().decode(await readFileAt(repo, 'HEAD', 'a b.txt'))).toBe('A2');
    expect(await readFileAt(repo, 'HEAD', 'missing.txt')).toBeUndefined();
    await expect(readFileAt(repo, 'nope', 'a b.txt')).rejects.toMatchObject({ condition: 'missing' });
  });

  it('parses records, including odd ones', () => {
    expect(parseTreeRecord('160000 commit abc\tsub')).toEqual({
      mode: '160000',
      type: 'commit',
      oid: 'abc',
      path: 'sub',
    });
    expect(parseTreeRecord('040000 tree abc\td')).toMatchObject({ type: 'tree' });
    expect(parseTreeRecord('\tp')).toEqual({ mode: '', type: 'blob', oid: '', path: 'p' });
    expect(parseIndexRecord('100644 abc 2\tf')).toEqual({ mode: '100644', oid: 'abc', stage: 2, path: 'f' });
    expect(parseIndexRecord('\tf')).toEqual({ mode: '', oid: '', stage: 0, path: 'f' });
  });
});

describe('lsIndex', () => {
  it('lists conflict stages', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'f.txt': 'base\n' });
    await repo.commit('base');
    await repo.branch('other');
    await repo.write({ 'f.txt': 'theirs\n' });
    await repo.commit('theirs');
    await repo.checkout('main');
    await repo.write({ 'f.txt': 'ours\n' });
    await repo.commit('ours');
    await repo.git(['merge', 'other'], [1]);
    const stages = (await lsIndex(repo)).map((entry) => entry.stage);
    expect(stages).toEqual([1, 2, 3]);
  });
});

describe('lsIndex in a hook', () => {
  const saved = process.env['GIT_INDEX_FILE'];
  afterEach(() => {
    if (saved === undefined) delete process.env['GIT_INDEX_FILE'];
    else process.env['GIT_INDEX_FILE'] = saved;
  });

  it('reads the temporary index git gives a hook (`git commit -a`), not .git/index', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'f.txt': 'one\n' });
    await repo.commit('one');
    await repo.write({ 'f.txt': 'two\n' });
    const next = join(repo.dir, '.git', 'next-index-1.lock');
    const env = { GIT_INDEX_FILE: next };
    await runGit(repo, ['read-tree', 'HEAD'], { env });
    await runGit(repo, ['add', 'f.txt'], { env });
    const staged = (await runGit(repo, ['hash-object', 'f.txt'])).stdout.toString().trim();
    const committed = (await lsIndex(repo))[0]?.oid;
    expect(committed).not.toBe(staged);
    process.env['GIT_INDEX_FILE'] = next;
    expect((await lsIndex(repo))[0]?.oid).toBe(staged);
  });

  it('ignores an index outside the repository (aspec run by a hook of another repository)', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'f.txt': 'one\n' });
    await repo.commit('one');
    const expected = await lsIndex(repo);
    process.env['GIT_INDEX_FILE'] = join((await tempDir()).path, 'index');
    expect(await lsIndex(repo)).toEqual(expected);
    process.env['GIT_INDEX_FILE'] = '';
    expect(await lsIndex(repo)).toEqual(expected);
  });
});

describe('diffNameStatus', () => {
  it('lists additions, modifications, deletions and renames', async () => {
    const repo = await gitSandbox();
    const body = 'line\n'.repeat(20);
    await repo.write({ 'keep.txt': 'k', 'gone.txt': 'g', 'old.txt': body });
    const a = await repo.commit('a');
    await repo.remove(['gone.txt', 'old.txt']);
    await repo.write({ 'keep.txt': 'k2', 'new.txt': 'n', 'moved/new-name.txt': body });
    const b = await repo.commit('b');
    const changes = await diffNameStatus(repo, a, b);
    expect(changes).toEqual([
      { status: 'D', path: 'gone.txt' },
      { status: 'M', path: 'keep.txt' },
      { status: 'R', from: 'old.txt', path: 'moved/new-name.txt', score: 100 },
      { status: 'A', path: 'new.txt' },
    ]);
  });

  it('parses copies, type changes, unknown codes and truncated input', () => {
    expect(parseNameStatus(['C075', 'a', 'b', 'T', 'c', 'X', 'd'])).toEqual([
      { status: 'C', from: 'a', path: 'b', score: 75 },
      { status: 'T', path: 'c' },
      { status: 'M', path: 'd' },
    ]);
    expect(parseNameStatus(['R100'])).toEqual([{ status: 'R', from: '', path: '', score: 100 }]);
    expect(parseNameStatus(['A'])).toEqual([{ status: 'A', path: '' }]);
  });
});
