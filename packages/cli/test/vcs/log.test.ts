import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../support/gitSandbox.ts';
import { firstParentLog, parseLogRecord } from '../../src/vcs/index.ts';

describe('firstParentLog', () => {
  it('lists the main-line commits that changed a path, oldest first, merges by their first parent', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'other.txt': '0' });
    const root = await repo.commit('root');
    await repo.write({ 'inv.txt': 'a\n' });
    const first = await repo.commit('first');
    await repo.write({ 'other.txt': '1' });
    await repo.commit('unrelated');
    await repo.branch('topic');
    await repo.write({ 'inv.txt': 'a\nb\n' });
    await repo.commit('topic change');
    await repo.checkout('main');
    const merge = await repo.merge('topic');
    const log = await firstParentLog(repo, 'HEAD', 'inv.txt');
    expect(log.map((entry) => entry.commit)).toEqual([first, merge]);
    expect(log[0]?.parents).toEqual([root]);
    expect(log[1]?.parents).toHaveLength(2);
    expect(await firstParentLog(repo, 'HEAD', 'missing.txt')).toEqual([]);
    await expect(firstParentLog(repo, 'nope', 'inv.txt')).rejects.toMatchObject({ condition: 'missing' });
  });

  it('parses records of root commits', () => {
    expect(parseLogRecord('abc')).toEqual({ commit: 'abc', parents: [] });
    expect(parseLogRecord('\nabc d e')).toEqual({ commit: 'abc', parents: ['d', 'e'] });
  });
});
