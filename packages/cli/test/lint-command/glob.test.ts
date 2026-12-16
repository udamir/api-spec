import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { globFiles, globRegex, isGlob, splitPattern } from '../../src/lint-command/glob.ts';
import { listTargets } from '../../src/lint-command/targets.ts';

let base = '';

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'aspec-lint-glob-')));
  for (const name of [
    'a.json',
    'b.yaml',
    '.hidden.json',
    'dir/c.json',
    'dir/deep/d.json',
    'dir/.dot/e.json',
    'f[1].json',
  ]) {
    mkdirSync(dirname(join(base, name)), { recursive: true });
    writeFileSync(join(base, name), '{}');
  }
  symlinkSync(join(base, 'dir'), join(base, 'link'));
  symlinkSync(join(base, 'missing'), join(base, 'broken.json'));
  symlinkSync(base, join(base, 'dir/deep/cycle'));
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

const relative = (files: readonly string[]): string[] => files.map((file) => file.slice(base.length + 1)).sort();

describe('globRegex', () => {
  it('translates glob syntax', () => {
    const cases: [string, string, boolean][] = [
      ['*.json', 'a.json', true],
      ['*.json', 'dir/c.json', false],
      ['?.json', 'a.json', true],
      ['**/*.json', 'a.json', true],
      ['**/*.json', 'dir/deep/d.json', true],
      ['dir/**', 'dir/deep/d.json', true],
      ['*.{json,yaml}', 'b.yaml', true],
      ['*.{json,{yml,yaml}}', 'b.yaml', true],
      ['*.{json', 'a.{json', true],
      ['[ab].json', 'b.json', true],
      ['[!ab].json', 'a.json', false],
      ['[a', '[a', true],
      ['a+b(c).json', 'a+b(c).json', true],
      ['[\\].json', '\\.json', true],
    ];
    for (const [pattern, path, matches] of cases)
      expect([pattern, path, globRegex(pattern).test(path)]).toEqual([pattern, path, matches]);
  });

  it('splits the static directories off', () => {
    expect(splitPattern('./dir/*.json')).toEqual({ base: './dir', rest: '*.json' });
    expect(splitPattern('dir/file.json')).toEqual({ base: 'dir', rest: 'file.json' });
    expect(isGlob('a/b.json')).toBe(false);
    expect(isGlob('a/{b,c}.json')).toBe(true);
  });
});

describe('globFiles', () => {
  it('matches files with dot files, through symbolic links, at the right depth', async () => {
    expect(relative(await globFiles('*.json', base))).toEqual(['.hidden.json', 'a.json', 'f[1].json']);
    expect(relative(await globFiles('**/*.json', base))).toEqual([
      '.hidden.json',
      'a.json',
      'dir/.dot/e.json',
      'dir/c.json',
      'dir/deep/d.json',
      'f[1].json',
      'link/.dot/e.json',
      'link/c.json',
      'link/deep/d.json',
    ]);
    expect(relative(await globFiles(`${base}\\dir\\*.json`, '/'))).toEqual(['dir/c.json']);
    expect(relative(await globFiles('nothing/*.json', base))).toEqual([]);
    expect(relative(await globFiles('a.json/*', base))).toEqual([]);
    expect(await globFiles('/*.no-such-extension', base)).toEqual([]);
  });
});

describe('listTargets', () => {
  it('lists literal files, glob matches and URLs, sorted, without duplicates', async () => {
    const targets = await listTargets(['a.json', '*.json', 'f[1].json', 'https://example.com/a.yaml'], false, base);
    expect(targets.unmatched).toEqual([]);
    expect(targets.files).toEqual([
      join(base, '.hidden.json'),
      join(base, 'a.json'),
      join(base, 'f[1].json'),
      'https://example.com/a.yaml',
    ]);
  });

  it('reports patterns without a file when asked to', async () => {
    const targets = await listTargets(['*.yaml', './*oops.{yml,yaml,json}', 'dir\\c.json'], true, base);
    expect(targets.unmatched).toEqual(['./*oops.{yml,yaml,json}']);
    expect(targets.files).toEqual([join(base, 'b.yaml'), join(base, 'dir/c.json')]);
  });
});
