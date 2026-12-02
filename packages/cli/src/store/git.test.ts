import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../../test/support/gitSandbox.ts';
import { STORE_FILES, decodeText, storeContract } from '../../test/support/storeContract.ts';
import { GitIndexStore, GitTreeStore, gitBlobId } from './index.ts';

describe('git stores', () => {
  it('read a commit and the index without a checkout', async () => {
    const repo = await gitSandbox();
    await repo.write(STORE_FILES);
    const first = await repo.commit('first');
    await repo.write({ 'b.yaml': 'changed' });
    await repo.git(['add', 'b.yaml']);
    await repo.write({ 'b.yaml': 'unstaged' });

    const tree = await GitTreeStore.open(repo, first);
    expect(tree.commit).toBe(first);
    expect(tree.kind).toBe('git-tree');
    await storeContract(tree);
    expect(decodeText(await tree.read('b.yaml'))).toBe('b');
    expect(tree.blobId('b.yaml')).toBe(gitBlobId(new TextEncoder().encode('b')));
    await tree.close();
    await tree.close();

    const index = await GitIndexStore.open(repo);
    expect(index.kind).toBe('git-index');
    expect(decodeText(await index.read('b.yaml'))).toBe('changed');
    expect(index.unmerged).toEqual([]);
    await index.close();
    await expect(GitTreeStore.open(repo, 'nope')).rejects.toMatchObject({ condition: 'missing' });
  });

  it('lists conflicted paths separately from stage 0', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'f.yaml': 'base\n', 'g.yaml': 'g' });
    await repo.commit('base');
    await repo.branch('other');
    await repo.write({ 'f.yaml': 'theirs\n' });
    await repo.commit('theirs');
    await repo.checkout('main');
    await repo.write({ 'f.yaml': 'ours\n' });
    await repo.commit('ours');
    await repo.git(['merge', 'other'], [1]);
    const index = await GitIndexStore.open(repo);
    expect(index.unmerged).toEqual(['f.yaml']);
    expect(await index.list()).toEqual(['g.yaml']);
    await index.close();
  });
});
