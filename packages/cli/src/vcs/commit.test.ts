import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../../test/support/gitSandbox.ts';
import { AspecError } from '../util/index.ts';
import { commitTree, configSet, formatMessage, runGit, text, writeTree } from './index.ts';

const identity = { name: 'Bot', email: 'bot@example.invalid', date: '2026-02-01T00:00:00Z' };

describe('formatMessage', () => {
  it('appends trailers as a final paragraph', () => {
    expect(formatMessage('Title\n\nBody\n\n')).toBe('Title\n\nBody\n');
    expect(formatMessage('Title', [{ key: 'Aspec-Migration', value: 'LB-1' }])).toBe(
      'Title\n\nAspec-Migration: LB-1\n',
    );
  });

  it('refuses malformed trailers', () => {
    expect(() => formatMessage('t', [{ key: 'bad key', value: 'v' }])).toThrow(AspecError);
    expect(() => formatMessage('t', [{ key: 'Key', value: 'a\nb' }])).toThrow(AspecError);
  });
});

describe('commitTree', () => {
  it('creates a deterministic merge commit with trailers', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'a.txt': '1' });
    const a = await repo.commit('a');
    await repo.branch('side');
    await repo.write({ 'b.txt': '2' });
    const b = await repo.commit('b');
    const tree = await writeTree(repo);
    const options = { tree, parents: [a, b], message: 'Merge', trailers: [{ key: 'Aspec-Base', value: a }], identity };
    const commit = await commitTree(repo, options);
    expect(await commitTree(repo, options)).toBe(commit);
    const raw = text(await runGit(repo, ['cat-file', 'commit', commit]));
    expect(raw).toContain(`parent ${a}\nparent ${b}\n`);
    expect(raw).toContain('committer Bot <bot@example.invalid> 1769904000 +0000');
    expect(raw.endsWith(`Merge\n\nAspec-Base: ${a}\n`)).toBe(true);
  });

  it('uses the configured identity when none is given', async () => {
    const repo = await gitSandbox();
    await configSet(repo, 'user.name', 'Configured');
    await configSet(repo, 'user.email', 'configured@example.invalid');
    const tree = await writeTree(repo);
    const commit = await commitTree(repo, { tree, parents: [], message: 'root' });
    expect(text(await runGit(repo, ['cat-file', 'commit', commit]))).toContain('author Configured');
  });
});
