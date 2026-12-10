import { readFile } from 'node:fs/promises';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vite-plus/test';
import { compileCacheDirectory, resultCacheBase } from '../../src/lint-command/cacheDir.ts';
import { CliError, EXIT_ERROR, EXIT_INTERNAL, EXIT_MISSING, exitStatus, fail } from '../../src/lint-command/failure.ts';
import { processIO, type CliIO } from '../../src/lint-command/io.ts';

const stream = (isTTY: boolean, error?: Error) => {
  const written: string[] = [];
  return {
    written,
    isTTY,
    columns: 120,
    write: (text: string, done: (error?: Error | null) => void) => {
      written.push(text);
      done(error ?? null);
    },
  };
};

const fakeProcess = (options: { tty: boolean; env?: Record<string, string>; error?: Error }) => {
  const stdin = Object.assign(Readable.from(['a', 'b']), { isTTY: options.tty ? true : undefined });
  return {
    cwd: () => '/work',
    env: options.env ?? {},
    stdin,
    stdout: stream(options.tty, options.error),
    stderr: stream(options.tty),
  } as unknown as NodeJS.Process & { stdout: { written: string[] } };
};

describe('processIO', () => {
  it('writes to the streams and reads stdin', async () => {
    const proc = fakeProcess({ tty: false });
    const io = processIO(proc);
    expect([io.cwd, io.stdinIsTTY, io.color, io.errorColor, io.width]).toEqual([
      '/work',
      false,
      false,
      false,
      undefined,
    ]);
    await io.stdout('out');
    await io.stderr('err');
    expect(proc.stdout.written).toEqual(['out']);
    expect(await io.readStdin('utf8')).toBe('ab');
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'fast-lint-io-')));
    await io.writeFile(join(dir, 'f.txt'), 'text');
    expect(readFileSync(join(dir, 'f.txt'), 'utf8')).toBe('text');
    rmSync(dir, { recursive: true, force: true });
  });

  it('colours terminals unless NO_COLOR or a dumb terminal', () => {
    expect(processIO(fakeProcess({ tty: true })).color).toBe(true);
    expect(processIO(fakeProcess({ tty: true })).width).toBe(120);
    expect(processIO(fakeProcess({ tty: true })).stdinIsTTY).toBe(true);
    expect(processIO(fakeProcess({ tty: true, env: { NO_COLOR: '1' } })).color).toBe(false);
    expect(processIO(fakeProcess({ tty: true, env: { TERM: 'dumb' } })).errorColor).toBe(false);
  });

  it('rejects a failed write', async () => {
    await expect(processIO(fakeProcess({ tty: false, error: new Error('EPIPE') })).stdout('x')).rejects.toThrow(
      'EPIPE',
    );
  });
});

describe('resultCacheBase', () => {
  it('is the cache directory unless the cache is off', () => {
    expect(resultCacheBase({ cache: true, cacheDir: 'c' }, {}, '/w')).toBe('/w/c');
    expect(resultCacheBase({ cache: true, cacheDir: undefined }, { FAST_LINT_CACHE_DIR: '/e' }, '/w')).toBe('/e');
    expect(resultCacheBase({ cache: false, cacheDir: 'c' }, {}, '/w')).toBeUndefined();
    expect(resultCacheBase({ cache: true, cacheDir: 'c' }, { FAST_LINT_CACHE: '0' }, '/w')).toBeUndefined();
  });
});

describe('compileCacheDirectory', () => {
  it('is off with --no-cache or FAST_LINT_CACHE=0', () => {
    expect(compileCacheDirectory(['--no-cache'], {}, '/w', '1.0.0')).toBeUndefined();
    expect(compileCacheDirectory(['--cache=false'], {}, '/w', '1.0.0')).toBeUndefined();
    expect(compileCacheDirectory([], { FAST_LINT_CACHE: '0' }, '/w', '1.0.0')).toBeUndefined();
  });

  it("lives in the option's, the environment's, node_modules' or the temporary directory, per version", () => {
    expect(compileCacheDirectory(['--cache-dir', 'c'], {}, '/w', '1.0.0')).toBe('/w/c/1.0.0/compile');
    expect(compileCacheDirectory(['--cache-dir=/c'], {}, '/w', '1.0.0')).toBe('/c/1.0.0/compile');
    expect(compileCacheDirectory(['--cacheDir', '/d'], {}, '/w', '1.0.0')).toBe('/d/1.0.0/compile');
    expect(compileCacheDirectory(['--cache-location', '/l'], {}, '/w', '1.0.0')).toBe('/l/1.0.0/compile');
    expect(compileCacheDirectory(['--cacheLocation=l'], {}, '/w', '1.0.0')).toBe('/w/l/1.0.0/compile');
    expect(compileCacheDirectory(['--cache-dir'], { FAST_LINT_CACHE_DIR: '/e' }, '/w', '2.0.0')).toBe(
      '/e/2.0.0/compile',
    );
    const here = join(import.meta.dirname, '../..');
    expect(compileCacheDirectory([], {}, here, '1.0.0')).toBe(
      join(here, 'node_modules/.cache/aspec/lint/1.0.0/compile'),
    );
    expect(compileCacheDirectory([], {}, '/no-such-dir', '1.0.0')).toBe(join(tmpdir(), 'aspec/lint/1.0.0/compile'));
    expect(
      compileCacheDirectory(['--cache-dir'], { ASPEC_LINT_CACHE_DIR: '/n', FAST_LINT_CACHE_DIR: '/e' }, '/w', '2.0.0'),
    ).toBe('/n/2.0.0/compile');
    expect(compileCacheDirectory([], { ASPEC_LINT_CACHE: '0' }, '/w', '1.0.0')).toBeUndefined();
    expect(compileCacheDirectory([], { FAST_LINT_CACHE: '0' }, '/w', '1.0.0')).toBeUndefined();
  });

  it('lives in .aspec/cache/lint in an aspec tree', () => {
    const tree = mkdtempSync(join(tmpdir(), 'aspec-lint-tree-'));
    writeFileSync(join(tree, 'aspec.yaml'), 'version: 1\n');
    expect(compileCacheDirectory([], {}, tree, '1.0.0')).toBe(join(tree, '.aspec/cache/lint/1.0.0/compile'));
  });
});

const recorder = (errorColor = false): CliIO & { err: string[] } => {
  const err: string[] = [];
  return {
    err,
    cwd: '/',
    stdinIsTTY: true,
    color: false,
    errorColor,
    width: undefined,
    env: {},
    stdout: () => Promise.resolve(),
    stderr: (text) => {
      err.push(text);
      return Promise.resolve();
    },
    readStdin: () => Promise.resolve(''),
    readFile: (path, encoding) => readFile(path, encoding),
    writeFile: () => Promise.resolve(),
  };
};

const coded = (code: string, cause?: unknown): Error => Object.assign(new Error(code, { cause }), { code });

describe("exitStatus (aspec's exit codes)", () => {
  it('is 2 for configuration, 3 for a missing file, 4 for an internal failure', () => {
    expect([EXIT_ERROR, EXIT_MISSING, EXIT_INTERNAL]).toEqual([2, 3, 4]);
    expect(exitStatus(new Error('boom'))).toBe(2);
    expect(exitStatus(coded('ruleset-invalid'))).toBe(2);
    expect(exitStatus(coded('ruleset-not-found'))).toBe(2);
    expect(exitStatus(coded('ruleset-not-found', coded('ENOENT')))).toBe(3);
    expect(exitStatus(coded('document-unreadable'))).toBe(3);
    expect(exitStatus(coded('ENOENT'))).toBe(3);
    expect(exitStatus(coded('internal'))).toBe(4);
    expect(exitStatus(new CliError('usage'))).toBe(2);
    expect(exitStatus(new CliError('gone', { missing: true }))).toBe(3);
    expect(exitStatus('thrown')).toBe(2);
  });

  it('takes the first of internal, configuration, missing among several errors', () => {
    expect(exitStatus(new AggregateError([coded('ENOENT'), coded('internal')]))).toBe(4);
    expect(exitStatus(new AggregateError([coded('ENOENT'), new Error('bad')]))).toBe(2);
    expect(exitStatus(new AggregateError([coded('ENOENT')]))).toBe(3);
    expect(exitStatus(new AggregateError([]))).toBe(2);
  });
});

describe('fail', () => {
  it('prints a CliError as its message, in red on a terminal', async () => {
    const io = recorder(true);
    expect(await fail(new CliError('bad'), false, io)).toBe(2);
    expect(io.err).toEqual(['\u001b[31mbad\u001b[39m']);
  });

  it('prints errors with their location and cause, as Spectral does', async () => {
    const io = recorder();
    const located = Object.assign(new Error('invalid rule'), {
      source: '/r.yaml',
      range: { start: { line: 1, character: 2 } },
    });
    const sourceOnly = Object.assign(new Error('no range'), { source: '/r.yaml', range: { start: { line: 'x' } } });
    const wrapped = new Error('outer', { cause: new Error('inner') });
    const error = new AggregateError([
      located,
      sourceOnly,
      wrapped,
      'text',
      Object.assign(new Error('n'), { source: 1 }),
    ]);
    expect(await fail(error, false, io)).toBe(2);
    expect(io.err.join('')).toBe(
      [
        'Error running aspec lint!',
        'Use --verbose flag to print the error stack.',
        'Error #1: /r.yaml:2:3 — invalid rule',
        'Error #2: /r.yaml — no range',
        'Error #3: inner',
        'Error #4: text',
        'Error #5: n',
        '',
      ].join('\n'),
    );
  });

  it('prints the stack with --verbose', async () => {
    const io = recorder();
    await fail(new Error('boom'), true, io);
    expect(io.err.join('')).toMatch(/^Error running aspec lint!\nError #1: boom\n {10}at /);
    const bare = recorder();
    const error = new Error('no stack');
    delete error.stack;
    await fail(error, true, bare);
    expect(bare.err.join('')).toBe('Error running aspec lint!\nError #1: no stack\n');
  });
});
