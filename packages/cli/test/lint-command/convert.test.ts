// `aspec lint convert` in process over a recording `CliIO`.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vite-plus/test';
import { conversionReport } from '../../src/lint-command/convert.ts';
import { convertArguments } from '../../src/lint-command/convertArgs.ts';
import type { CliIO } from '../../src/lint-command/io.ts';
import { run } from '../../src/lint-command/run.ts';
import { convertHelp } from '../../src/lint-command/usage.ts';

const dirs: string[] = [];

const tree = (files: Readonly<Record<string, string>>): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aspec-lint-cli-convert-')));
  dirs.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
};

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const execute = async (argv: string[], cwd: string) => {
  const recorded = { status: -1, out: '', err: '' };
  const io: CliIO = {
    cwd,
    stdinIsTTY: true,
    color: false,
    errorColor: false,
    env: {},
    stdout: (text) => {
      recorded.out += text;
      return Promise.resolve();
    },
    stderr: (text) => {
      recorded.err += text;
      return Promise.resolve();
    },
    readStdin: () => Promise.resolve(''),
    writeFile: (path, text) => writeFile(path, text),
  };
  recorded.status = await run(argv, io);
  return recorded;
};

const SPECTRAL = `rules:
  own-title:
    given: $.info
    severity: error
    then: { field: title, function: truthy }
  own-keys:
    given: $.paths[*]~
    then: { function: pattern, functionOptions: { match: "^/" } }
`;

const CUSTOM = `${SPECTRAL}  own-custom:
    given: $.info
    then: { function: mine }
`;

const API = "openapi: 3.0.3\ninfo: { title: T, version: '1' }\npaths: {}\n";

describe('aspec lint convert', () => {
  it('prints the configuration on stdout and the report on stderr', async () => {
    const cwd = tree({ '.spectral.yaml': SPECTRAL });
    const { status, out, err } = await execute(['convert'], cwd);
    expect(status).toBe(0);
    expect(out).toMatch(/^# Converted by aspec lint convert from \.spectral\.yaml\n/);
    expect(out).toContain('  own-title:\n');
    expect(err).toMatch(/^rule +file +outcome +target +note\n/);
    expect(err).toMatch(/own-title +\.spectral\.yaml +declarative +own-title\n/);
    expect(err).toContain('2 rules: 0 catalog, 2 declarative, 0 approximate, 0 imported, 0 unconvertible\n');
  });

  it('exits 1 when a rule does not convert, 0 when it is kept running with --keep import', async () => {
    const cwd = tree({ 'rules.yaml': CUSTOM });
    const dropped = await execute(['convert', 'rules.yaml'], cwd);
    expect(dropped.status).toBe(1);
    expect(dropped.err).toMatch(/own-custom +rules\.yaml +unconvertible +custom-function: the function "mine"\n/);
    const kept = await execute(['convert', 'rules.yaml', '--keep', 'import'], cwd);
    expect(kept.status).toBe(0);
    expect(kept.out).toContain('extends:\n  - - rules.yaml\n    - "off"\n');
    expect(kept.err).toMatch(/own-custom +rules\.yaml +imported/);
  });

  it('verifies the conversion on documents', async () => {
    const cwd = tree({ '.spectral.yaml': SPECTRAL, 'api.yaml': API, 'eslint.config.mjs': 'export default []\n' });
    const { status, err } = await execute(
      ['convert', '.spectral.yaml', 'eslint.config.mjs', '--verify', 'api.yaml'],
      cwd,
    );
    expect(status).toBe(0);
    expect(err).toContain(
      'Verified on 1 documents:\n  own-title → own-title: 0 both, 0 only spectral, 0 only native\n',
    );
    expect(err).toContain('Not verified (run by their tool only): eslint.config.mjs\n');
    const missing = await execute(['convert', '--verify', 'missing/*.yaml'], cwd);
    expect(missing).toMatchObject({
      status: 2,
      err: 'No files found to verify with. Please check your file path and try again\n',
    });
  });

  it('counts the results both report and lists the native results of no converted rule', async () => {
    const cwd = tree({
      '.spectral.yaml': 'rules:\n  own:\n    given: $.info\n    then: { field: title, function: falsy }\n',
      'kept.yaml': 'rules:\n  kept:\n    given: $.info.title^\n    then: { field: contact, function: truthy }\n',
      'api.yaml': API,
    });
    const { err } = await execute(['convert', '--verify', 'api.yaml'], cwd);
    expect(err).toContain('  own → own: 1 both, 0 only spectral, 0 only native\n');
    const kept = await execute(['convert', 'kept.yaml', '--keep', 'import', '--verify', 'api.yaml'], cwd);
    expect(kept.err).toMatch(/imported, 0 unconvertible\nVerified on 1 documents:\n$/);
  });

  it('counts the native results of no converted rule and the results a kept tool reports twice', () => {
    const verification = { documents: 1, rules: [], unmatched: [], skipped: [] };
    const result = {
      cwd: '/',
      inputs: [],
      config: {},
      text: '',
      entries: [],
      totals: { rules: 0, catalog: 0, declarative: 0, approximate: 0, imported: 0, unconvertible: 0 },
    };
    const twice = { code: 'operation-summary', file: 'api.yaml', pointer: '/paths', message: 'm' };
    expect(conversionReport(result, { ...verification, unmatched: [twice], duplicated: [twice] })).toContain(
      '  1 native results of no converted rule\n  1 results reported twice (by a kept tool for a converted rule)\n',
    );
  });

  it('--write writes the file (--force replaces one), the report on stderr', async () => {
    const cwd = tree({ '.spectral.yaml': SPECTRAL });
    const written = await execute(['convert', '--write'], cwd);
    expect(written.status).toBe(0);
    expect(written.out).toBe('');
    expect(written.err).toMatch(/Wrote aspec-lint\.yaml\n$/);
    expect(readFileSync(join(cwd, 'aspec-lint.yaml'), 'utf8')).toMatch(/^# Converted by aspec lint convert/);
    expect(await execute(['convert', '--write'], cwd)).toMatchObject({
      status: 2,
      err: 'aspec-lint.yaml exists: use --force to replace it\n',
    });
    expect((await execute(['convert', '--write', '--force'], cwd)).status).toBe(0);
    expect((await execute(['convert', '--write=out.yaml'], cwd)).err).toMatch(/Wrote out\.yaml\n$/);
  });

  it('--json prints the configuration and the report', async () => {
    const cwd = tree({ '.spectral.yaml': SPECTRAL, 'api.yaml': API });
    const plain = JSON.parse((await execute(['convert', '--json'], cwd)).out) as Record<string, unknown>;
    expect(Object.keys(plain)).toEqual(['inputs', 'config', 'text', 'entries', 'totals', 'written']);
    expect(plain['written']).toBeNull();
    const verified = await execute(['convert', '--json', '--verify', 'api.yaml', '--write', 'x.yaml'], cwd);
    const parsed = JSON.parse(verified.out) as { verification: { documents: number }; written: string };
    expect(parsed.verification.documents).toBe(1);
    expect(parsed.written).toBe('x.yaml');
    expect(verified.err).toBe('');
  });

  it('fails without a configuration, with exit status 2', async () => {
    const { status, err } = await execute(['convert'], tree({ 'readme.md': '' }));
    expect(status).toBe(2);
    expect(err).toContain('No configuration to convert found in');
  });

  it('prints its help and refuses unknown options and values', async () => {
    const cwd = tree({});
    expect(await execute(['convert', '--help'], cwd)).toMatchObject({ status: 0, out: `${convertHelp()}\n` });
    expect(await execute(['convert', '--nope'], cwd)).toMatchObject({
      status: 2,
      err: `${convertHelp()}\n\nUnknown arguments: nope\n`,
    });
    const invalid = await execute(['convert', '--keep', 'all'], cwd);
    expect(invalid.status).toBe(2);
    expect(invalid.err).toContain('Argument: keep, Given: "all", Choices: "drop", "import"');
    expect((await execute(['convert', '--verify'], cwd)).err).toContain(
      'Not enough arguments: --verify needs a document',
    );
  });

  it('parses its arguments', () => {
    expect(
      convertArguments(['convert', 'a.yaml', 'b.yaml', '--write', '--verify', 'x.yaml', '--verify', 'y.yaml']),
    ).toEqual({
      kind: 'convert',
      files: ['a.yaml', 'b.yaml'],
      write: 'aspec-lint.yaml',
      force: false,
      keep: 'drop',
      verify: ['x.yaml', 'y.yaml'],
      json: false,
    });
    expect(convertArguments(['convert', '--write', 'out.yaml', '--keep', 'import', '--json', '--force'])).toMatchObject(
      {
        files: [],
        write: 'out.yaml',
        keep: 'import',
        json: true,
        force: true,
      },
    );
  });
});
