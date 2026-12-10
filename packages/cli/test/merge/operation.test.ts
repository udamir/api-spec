import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { tempDir } from '../support/tempDir.ts';
import { currentIsIncomingFile, detectOperation } from '../../src/merge/operation.ts';

async function gitDir(files: Readonly<Record<string, string>>): Promise<string> {
  const dir = (await tempDir()).path;
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);

describe('detectOperation', () => {
  it('detects a rebase (merge backend) by its last pick', async () => {
    const dir = await gitDir({
      'rebase-merge/head-name': 'refs/heads/feature\n',
      'rebase-merge/done': `pick ${A} one\n# comment\nexec make\nfixup ${B} two\n`,
    });
    expect(detectOperation(dir, {})).toEqual({ kind: 'rebase', head: B });
  });

  it('detects a rebase (apply backend) by its original commit, and one without a known commit', async () => {
    const apply = await gitDir({ 'rebase-apply/rebasing': '', 'rebase-apply/original-commit': `${C}\n` });
    expect(detectOperation(apply, {})).toEqual({ kind: 'rebase', head: C });
    const unknown = await gitDir({ 'rebase-merge/head-name': 'refs/heads/feature\n' });
    expect(detectOperation(unknown, {})).toEqual({ kind: 'rebase' });
  });

  it('detects a merge by the GITHEAD variables, or by MERGE_HEAD after it stopped', async () => {
    const dir = await gitDir({});
    expect(detectOperation(dir, { [`GITHEAD_${B}`]: 'x', [`GITHEAD_${A}`]: 'y', GITHEAD_short: 'z' })).toEqual({
      kind: 'merge',
      head: A,
    });
    const stopped = await gitDir({ MERGE_HEAD: `${C}\n${A}\n` });
    expect(detectOperation(stopped, {})).toEqual({ kind: 'merge', head: C });
  });

  it('detects a cherry-pick and a revert; nothing else is no operation', async () => {
    expect(detectOperation(await gitDir({ CHERRY_PICK_HEAD: `${A}\n` }), {})).toEqual({ kind: 'cherry-pick', head: A });
    expect(detectOperation(await gitDir({ REVERT_HEAD: `${B}\n` }), {})).toEqual({ kind: 'revert', head: B });
    expect(detectOperation(await gitDir({ MERGE_HEAD: '\n' }), {})).toEqual({ kind: 'none' });
  });

  it('swaps the roles only in a rebase', () => {
    expect(currentIsIncomingFile({ kind: 'rebase' })).toBe(true);
    expect(currentIsIncomingFile({ kind: 'merge', head: A })).toBe(false);
  });
});
