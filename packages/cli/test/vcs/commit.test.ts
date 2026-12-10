import { chmod, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../support/gitSandbox.ts';
import { AspecError } from '../../src/util/index.ts';
import { commitTree, configSet, formatMessage, runGit, text, treeWithFiles, writeTree } from '../../src/vcs/index.ts';

const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);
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

describe('treeWithFiles', () => {
  it('keeps the mode a written file has in the modes commit, else in the base, else writes a regular file', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'run.sh': '#!/bin/sh\n', 'tool.sh': '#!/bin/sh\n' });
    await chmod(join(repo.dir, 'run.sh'), 0o755);
    const base = await repo.commit('base');
    await repo.write({ 'real.txt': 'x\n' });
    await symlink('real.txt', join(repo.dir, 'link'));
    await chmod(join(repo.dir, 'tool.sh'), 0o755);
    const other = await repo.commit('other');
    const folder = await mkdtemp(join(tmpdir(), 'aspec-tree-'));
    try {
      const files = new Map([
        ['run.sh', bytes('#!/bin/sh\necho\n')],
        ['tool.sh', bytes('#!/bin/sh\necho\n')],
        ['link', bytes('real.txt')],
        ['new.txt', bytes('new\n')],
      ]);
      const tree = await treeWithFiles(repo, { base, files, modes: other, index: join(folder, 'index') });
      const listed = text(await runGit(repo, ['ls-tree', tree]))
        .trim()
        .split('\n');
      expect(listed.map((line) => `${line.split(' ')[0]} ${line.split('\t')[1]}`)).toEqual([
        '120000 link',
        '100644 new.txt',
        '100755 run.sh',
        '100755 tool.sh',
      ]);
      const plain = await treeWithFiles(repo, { base, files, index: join(folder, 'plain') });
      const modes = text(await runGit(repo, ['ls-tree', plain, '--', 'run.sh', 'tool.sh', 'link']))
        .trim()
        .split('\n');
      expect(modes.map((line) => line.split(' ')[0])).toEqual(['100644', '100755', '100644']);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
