import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../support/gitSandbox.ts';
import { currentBranch, isAncestor, mergeBase, resolveRef, revParse, updateRef } from '../../src/vcs/index.ts';

describe('refs', () => {
  it('resolves revisions, ancestry and merge bases', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'a.txt': '1' });
    const first = await repo.commit('first');
    await repo.branch('topic');
    await repo.write({ 'b.txt': '2' });
    const topic = await repo.commit('topic');
    await repo.checkout('main');
    await repo.write({ 'c.txt': '3' });
    const main = await repo.commit('main');

    expect(await revParse(repo, 'HEAD')).toBe(main);
    expect(await revParse(repo, 'HEAD', 'tree')).toMatch(/^[0-9a-f]{40}$/);
    expect(await revParse(repo, 'nope')).toBeUndefined();
    expect(await resolveRef(repo, 'topic')).toBe(topic);
    await expect(resolveRef(repo, 'nope')).rejects.toMatchObject({
      condition: 'missing',
      seed: { template: 'object-missing', actual: 'nope', command: 'git fetch' },
    });
    expect(await mergeBase(repo, 'main', 'topic')).toBe(first);
    expect(await isAncestor(repo, first, 'topic')).toBe(true);
    expect(await isAncestor(repo, 'topic', 'main')).toBe(false);
  });

  it('returns no merge base for unrelated histories', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'a.txt': '1' });
    await repo.commit('a');
    await repo.git(['checkout', '--quiet', '--orphan', 'other']);
    await repo.write({ 'b.txt': '2' });
    await repo.commit('b');
    expect(await mergeBase(repo, 'main', 'other')).toBeUndefined();
  });

  it('reports the current branch and a detached HEAD', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'a.txt': '1' });
    const head = await repo.commit('a');
    expect(await currentBranch(repo)).toBe('main');
    await repo.checkout(head);
    expect(await currentBranch(repo)).toBeUndefined();
  });

  it('updates refs with compare-and-swap', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'a.txt': '1' });
    const a = await repo.commit('a');
    await repo.write({ 'a.txt': '2' });
    const b = await repo.commit('b');
    await updateRef(repo, { ref: 'refs/heads/side', to: a });
    expect(await revParse(repo, 'side')).toBe(a);
    await updateRef(repo, { ref: 'refs/heads/side', to: b, from: a, reason: 'test' });
    expect(await revParse(repo, 'side')).toBe(b);
    await expect(updateRef(repo, { ref: 'refs/heads/side', to: a, from: a })).rejects.toMatchObject({
      condition: 'internal',
    });
  });
});
