import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { gitSandbox } from '../support/gitSandbox.ts';
import { tempDir } from '../support/tempDir.ts';
import { AspecError } from '../../src/util/index.ts';
import { checkRevision, firstLine, gitEnv, gitFailure, runGit, splitNul, text } from '../../src/vcs/index.ts';

async function rejection(promise: Promise<unknown>): Promise<AspecError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AspecError) return error;
    throw error;
  }
  throw new Error('expected a rejection');
}

describe('gitEnv', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('drops inherited GIT_ variables and pins locale and prompts', () => {
    vi.stubEnv('GIT_DIR', '/elsewhere');
    vi.stubEnv('GIT_INDEX_FILE', '/x');
    const env = gitEnv(true);
    expect(env['GIT_DIR']).toBeUndefined();
    expect(env['GIT_INDEX_FILE']).toBeUndefined();
    expect(env['LC_ALL']).toBe('C');
    expect(env['GIT_TERMINAL_PROMPT']).toBe('0');
    expect(env['GIT_CONFIG_NOSYSTEM']).toBe('1');
    expect(env['GIT_CONFIG_GLOBAL']).toBeDefined();
    expect(env['PATH']).toBe(process.env['PATH']);
  });

  it('keeps user configuration when not isolated and adds extras', () => {
    const env = gitEnv(false, { GIT_AUTHOR_NAME: 'x' });
    expect(env['GIT_CONFIG_GLOBAL']).toBeUndefined();
    expect(env['GIT_AUTHOR_NAME']).toBe('x');
  });
});

describe('runGit', () => {
  it('returns output and accepts listed exit codes', async () => {
    const repo = await gitSandbox();
    const version = await runGit(repo, ['--version']);
    expect(text(version)).toMatch(/^git version/);
    expect(firstLine(version)).toMatch(/^git version/);
    const missing = await runGit(repo, ['rev-parse', '--verify', '--quiet', 'nope'], { okExitCodes: [1] });
    expect(missing.exitCode).toBe(1);
  });

  it('survives a process that exits without reading stdin', async () => {
    const repo = await gitSandbox();
    const output = await runGit(repo, ['--version'], { input: 'x'.repeat(8_000_000) });
    expect(output.exitCode).toBe(0);
  });

  it('writes stdin', async () => {
    const repo = await gitSandbox();
    const output = await runGit(repo, ['hash-object', '--stdin'], { input: 'hello\n' });
    expect(firstLine(output)).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
  });

  it('maps a failure outside a repository to RT-002 not-a-repository', async () => {
    const dir = await tempDir();
    const error = await rejection(runGit({ cwd: dir.path }, ['rev-parse', 'HEAD']));
    expect(error.condition).toBe('missing');
    expect(error.seed.template).toBe('not-a-repository');
  });

  it('maps other failures to RT-001 git-failed with the exit code', async () => {
    const repo = await gitSandbox();
    const error = await rejection(runGit(repo, ['cat-file', '-t', 'deadbeef']));
    expect(error.condition).toBe('internal');
    expect(error.seed).toMatchObject({ rule: 'RT-001', template: 'git-failed', actual: { command: 'cat-file' } });
  });

  it('maps a missing git binary and a missing directory to RT-002', async () => {
    const dir = await tempDir();
    const noGit = await rejection(runGit({ cwd: dir.path, binary: join(dir.path, 'no-git') }, ['--version']));
    expect(noGit.seed.template).toBe('git-missing');
    const noDir = await rejection(runGit({ cwd: join(dir.path, 'missing') }, ['--version']));
    expect(noDir.seed.template).toBe('directory-missing');
  });

  it('reports a process killed by a signal as a failure', async () => {
    const dir = await tempDir();
    const error = await rejection(
      runGit({ cwd: dir.path, binary: process.execPath }, ['-e', 'process.kill(process.pid, "SIGKILL")']),
    );
    expect(error.seed.actual).toMatchObject({ exitCode: -1 });
  });
});

describe('gitFailure', () => {
  it('handles empty arguments', () => {
    const error = gitFailure([], { exitCode: 2, stdout: Buffer.alloc(0), stderr: ' boom \n' });
    expect(error.seed.actual).toEqual({ command: '', exitCode: 2, stderr: 'boom' });
  });
});

describe('splitNul / firstLine', () => {
  it('drops the empty tail only', () => {
    expect(splitNul('a\0b\0')).toEqual(['a', 'b']);
    expect(splitNul('')).toEqual([]);
    expect(splitNul('a')).toEqual(['a']);
    expect(splitNul('a\0\0')).toEqual(['a', '']);
    expect(firstLine({ exitCode: 0, stdout: Buffer.alloc(0), stderr: '' })).toBe('');
  });
});

describe('checkRevision', () => {
  it('accepts revision names and suffixes', () => {
    for (const ok of ['HEAD', 'main', 'origin/main', 'HEAD~2', 'a1b2c3^{commit}', 'refs/heads/x', 'v1.0']) {
      expect(checkRevision(ok)).toBe(ok);
    }
  });

  it('refuses option-like and malformed names', () => {
    for (const bad of ['', '-x', '--output=/tmp/x', 'a b', 'a..b', ':path', '~1', 'a\0b']) {
      expect(() => checkRevision(bad)).toThrow(AspecError);
    }
  });
});
