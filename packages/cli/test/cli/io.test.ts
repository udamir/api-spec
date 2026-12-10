import { spawnSync } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vite-plus/test';
import { tempDir } from '../support/tempDir.ts';
import { AspecError } from '../../src/util/index.ts';
import {
  RULE_SETS,
  SCHEMAS,
  cliRegistry,
  commandNameOf,
  commandOf,
  discoverCommands,
  isCommandModule,
  parseReportTargets,
  processIo,
  writeFileAtomic,
} from '../../src/cli/index.ts';

function unavailable(): never {
  throw new TypeError('import.meta.glob is not a function');
}

function templateOf(action: () => unknown): string | undefined {
  try {
    action();
  } catch (error) {
    if (error instanceof AspecError) return error.seed.template;
  }
  return undefined;
}

describe('processIo', () => {
  it('writes to the process streams and files', async () => {
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const io = processIo();
    io.stdout('o');
    io.stderr('e');
    expect(out).toHaveBeenCalledWith('o');
    expect(err).toHaveBeenCalledWith('e');
    out.mockRestore();
    err.mockRestore();
    expect(io.cwd).toBe(process.cwd());
    const dir = await tempDir();
    await io.writeFile(join(dir.path, 'x.txt'), 'x');
    expect(await readFile(join(dir.path, 'x.txt'), 'utf8')).toBe('x');
  });

  it('writes files atomically, creating folders', async () => {
    const dir = await tempDir();
    await writeFileAtomic(join(dir.path, 'a/b/c.json'), '{}');
    expect(await readFile(join(dir.path, 'a/b/c.json'), 'utf8')).toBe('{}');
    expect(await readdir(join(dir.path, 'a/b'))).toEqual(['c.json']);
  });

  it('writes straight to a device or a pipe, which a rename cannot replace', async () => {
    await writeFileAtomic('/dev/null', '{}');
    const dir = await tempDir();
    const fifo = join(dir.path, 'report.fifo');
    expect(spawnSync('mkfifo', [fifo]).status).toBe(0);
    const reader = readFile(fifo, 'utf8');
    await writeFileAtomic(fifo, '{"ok":true}');
    expect(await reader).toBe('{"ok":true}');
    expect(await readdir(dir.path)).toEqual(['report.fifo']);
  });
});

describe('parseReportTargets', () => {
  it('parses formats and files', () => {
    expect(parseReportTargets('text')).toEqual([{ format: 'text' }]);
    expect(parseReportTargets('json=out.json, md')).toEqual([{ format: 'json', file: 'out.json' }, { format: 'md' }]);
    expect(parseReportTargets('sarif=a=b')).toEqual([{ format: 'sarif', file: 'a=b' }]);
  });

  it('refuses unknown formats, empty files and two stdout targets', () => {
    expect(templateOf(() => parseReportTargets('html'))).toBe('unknown-format');
    expect(templateOf(() => parseReportTargets('json='))).toBe('invalid-option');
    expect(templateOf(() => parseReportTargets('json,md'))).toBe('report-targets');
  });
});

describe('catalog and discovery', () => {
  it('builds the registry from rule sets and ships the report schema', () => {
    expect(cliRegistry().size).toBe(RULE_SETS.flat().length);
    expect(cliRegistry([]).size).toBe(0);
    expect(Object.keys(SCHEMAS)).toEqual(['report', 'manifest', 'migration']);
  });

  it('discovers the command modules through the build-time glob', async () => {
    const modules = await discoverCommands();
    expect(modules.length).toBeGreaterThan(0);
    expect(modules.every(isCommandModule)).toBe(true);
  });

  it('falls back to importing the commands folder when the glob is unavailable', async () => {
    const fromSource = await discoverCommands({ glob: unavailable });
    expect(fromSource).toEqual(await discoverCommands());
    const dir = await tempDir();
    await writeFile(join(dir.path, 'a.mjs'), 'export function register() {}\n');
    await writeFile(join(dir.path, 'b.mjs'), 'export const notACommand = 1;\n');
    await writeFile(join(dir.path, 'c.test.mjs'), 'throw new Error("never imported");\n');
    await writeFile(join(dir.path, 'README.md'), '# not code\n');
    const directory = new URL(`file://${dir.path}/`);
    expect(await discoverCommands({ glob: unavailable, directory })).toHaveLength(1);
    expect(await discoverCommands({ glob: unavailable, directory, command: 'a' })).toHaveLength(1);
    expect(await discoverCommands({ glob: unavailable, directory, command: 'b' })).toHaveLength(0);
    expect(isCommandModule(null)).toBe(false);
    expect(isCommandModule({ register: 1 })).toBe(false);
  });

  it('imports only the module named after the command, every module otherwise', async () => {
    const imported: string[] = [];
    const loader = (name: string) => async () => {
      imported.push(name);
      return { register: () => undefined };
    };
    const glob = () => ({
      './commands/b.ts': loader('b'),
      './commands/a.ts': loader('a'),
      './commands/c.ts': loader('c'),
    });
    expect(await discoverCommands({ glob, command: 'b' })).toHaveLength(1);
    expect(imported).toEqual(['b']);
    imported.length = 0;
    expect(await discoverCommands({ glob, command: 'help' })).toHaveLength(3);
    expect(await discoverCommands({ glob })).toHaveLength(3);
    expect(imported).toEqual(['a', 'b', 'c', 'a', 'b', 'c']);
    const real = await discoverCommands({ command: 'merge-file' });
    expect(real).toHaveLength(1);
    expect(commandNameOf('./commands/merge-file.ts')).toBe('merge-file');
    expect(commandNameOf('rules.mjs')).toBe('rules');
  });

  it('finds the command in argv after the global options', () => {
    expect(commandOf(['merge-file', 'O', 'A', 'B'])).toBe('merge-file');
    expect(commandOf(['--report', 'json', '--cwd', 'x', 'check', '--strict'])).toBe('check');
    expect(commandOf(['--report=json', 'rules'])).toBe('rules');
    expect(commandOf(['--help'])).toBeUndefined();
    expect(commandOf([])).toBeUndefined();
    expect(commandOf(['--cwd'])).toBeUndefined();
  });
});
