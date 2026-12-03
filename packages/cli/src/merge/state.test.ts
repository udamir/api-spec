import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../../test/support/gitSandbox.ts';
import { json } from '../../test/support/json.ts';
import { tempDir } from '../../test/support/tempDir.ts';
import { conflictId, locateRepository, recordMerge } from './state.ts';

describe('locateRepository', () => {
  it('finds the git directory and the state path inside a repository', async () => {
    const sandbox = await gitSandbox();
    await mkdir(join(sandbox.dir, 'sub'));
    expect(await locateRepository(join(sandbox.dir, 'sub'))).toEqual({
      gitDir: join(sandbox.dir, '.git'),
      statePath: join(sandbox.dir, '.git', 'aspec', 'merge-state.json'),
    });
  });

  it('is undefined outside a repository or without git', async () => {
    const dir = (await tempDir()).path;
    expect(await locateRepository(dir)).toBeUndefined();
    expect(await locateRepository(dir, join(dir, 'no-git'))).toBeUndefined();
  });
});

describe('recordMerge', () => {
  it('starts over when the state is unreadable, not an object, or of another operation', async () => {
    const dir = (await tempDir()).path;
    const statePath = join(dir, 'aspec', 'merge-state.json');
    const repository = { gitDir: dir, statePath };
    await mkdir(join(dir, 'aspec'));
    for (const previous of [
      '{',
      '[1]',
      '{}',
      JSON.stringify({ operation: { kind: 'merge', head: 'x' }, files: { old: 1 } }),
    ]) {
      await writeFile(statePath, previous);
      await recordMerge(repository, { kind: 'merge', head: 'y' }, 'b.yaml', { clean: true });
      expect(json(await readFile(statePath, 'utf8'))).toEqual({
        schema: 'aspec-merge-state/1',
        operation: { kind: 'merge', head: 'y' },
        files: { 'b.yaml': { clean: true } },
      });
    }
    await recordMerge(repository, { kind: 'merge', head: 'y' }, 'a.yaml', { clean: false });
    expect(Object.keys(Object.fromEntries(Object.entries(json(await readFile(statePath, 'utf8')) ?? {})))).toEqual([
      'schema',
      'operation',
      'files',
    ]);
    expect(await readFile(statePath, 'utf8')).toMatch(/"a\.yaml"[\s\S]*"b\.yaml"/);
  });
});

describe('conflictId', () => {
  it('is 12 hex digits of rule, file and identity path', () => {
    expect(conflictId('MG-001', 'a.yaml', '/x')).toMatch(/^[0-9a-f]{12}$/);
    expect(conflictId('MG-001', 'a.yaml', '/x')).not.toBe(conflictId('MG-001', 'a.yaml', '/y'));
  });
});
