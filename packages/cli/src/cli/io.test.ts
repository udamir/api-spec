import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vite-plus/test';
import { tempDir } from '../../test/support/tempDir.ts';
import { AspecError } from '../util/index.ts';
import {
  RULE_SETS,
  SCHEMAS,
  cliRegistry,
  discoverCommands,
  isCommandModule,
  parseReportTargets,
  processIo,
  writeFileAtomic,
} from './index.ts';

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
    const fromSource = await discoverCommands(unavailable);
    expect(fromSource).toEqual(await discoverCommands());
    const dir = await tempDir();
    await writeFile(join(dir.path, 'a.mjs'), 'export function register() {}\n');
    await writeFile(join(dir.path, 'b.mjs'), 'export const notACommand = 1;\n');
    await writeFile(join(dir.path, 'c.test.mjs'), 'throw new Error("never imported");\n');
    await writeFile(join(dir.path, 'README.md'), '# not code\n');
    const found = await discoverCommands(unavailable, new URL(`file://${dir.path}/`));
    expect(found).toHaveLength(1);
    expect(isCommandModule(null)).toBe(false);
    expect(isCommandModule({ register: 1 })).toBe(false);
  });
});
