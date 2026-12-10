// `aspec lint convert` (and `migrate --native` through it) in process over a recording `CliIO`.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ConvertRun } from '@api-spec/lint/convert';
import { afterAll, describe, expect, it } from 'vite-plus/test';
import { convertArguments } from '../../src/lint-command/convertArgs.ts';
import { conversionReport, statusOf } from '../../src/lint-command/convert.ts';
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
    width: undefined,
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
    readFile: (path, encoding) => readFile(path, encoding),
    writeFile: (path, text) => writeFile(path, text),
  };
  recorded.status = await run(argv, io);
  return recorded;
};

const SPECTRAL = `formats: [oas3]
rules:
  own-title:
    given: $.info
    then: { field: title, function: truthy }
  own-keys:
    given: $.paths[*]~
    then: { field: x, function: truthy }
  own-none:
    given: $.nothing
    then: { field: x, function: truthy }
`;

const API = "openapi: 3.0.3\ninfo: { title: T, version: '1' }\npaths: {}\n";

describe('aspec lint convert', () => {
  it('prints the configuration and the report, verified on the documents', async () => {
    const cwd = tree({ '.spectral.yaml': SPECTRAL, 'api.yaml': API });
    const { status, out, err } = await execute(['convert', '.spectral.yaml', 'api.yaml'], cwd);
    expect(status).toBe(0);
    expect(out).toMatch(/^# aspec lint configuration converted from \.spectral\.yaml/);
    expect(out).toMatch(/own-title:\n {4}severity: warn\n {4}dialect: spectral/);
    expect(err).toMatch(/^rule +source +route +fidelity +output +verified\n/);
    expect(err).toMatch(
      /own-title +\.spectral\.yaml +tree +exact +aspec-lint\.yaml +1 docs, \d+ results, 2\/3 mutations fired =/,
    );
    expect(err).toMatch(/own-none +.* 1 docs, 0 results =/);
    expect(err).toMatch(/own-keys .* fallback +not convertible .* a key match/);
    expect(err).toMatch(/exact: 2, not convertible: 1\nVerified on 1 documents and 3 mutations: \d+ results/);
  });

  it('writes aspec-lint.yaml, refuses to replace one, prints JSON, and fails --strict on unexercised rules', async () => {
    const cwd = tree({ '.spectral.yaml': SPECTRAL, 'api.yaml': API });
    const written = await execute(['convert', '-r', '.spectral.yaml', '--write', '--no-mutations', 'api.yaml'], cwd);
    expect(written.status).toBe(0);
    expect(written.out).toMatch(/^Wrote aspec-lint\.yaml\n/);
    expect(readFileSync(join(cwd, 'aspec-lint.yaml'), 'utf8')).toMatch(/own-title/);
    const again = await execute(['convert', '.spectral.yaml', '--write'], cwd);
    expect(again.status).toBe(2);
    expect(again.err).toMatch(/aspec-lint\.yaml exists: use --force/);
    expect((await execute(['convert', '.spectral.yaml', '--write', '--force'], cwd)).status).toBe(0);
    const json = await execute(['convert', '.spectral.yaml', 'api.yaml', '--json', '--strict'], cwd);
    expect(json.status).toBe(1);
    const parsed = JSON.parse(json.out) as {
      rules: unknown[];
      verification: { rules: Record<string, unknown> };
    };
    expect(Object.keys(parsed.verification.rules)).toContain('own-title');
    const plain = await execute(['convert', '.spectral.yaml', '--json'], cwd);
    expect(JSON.parse(plain.out)).toMatchObject({ verification: { corpus: 'samples', documents: 6 } });
    expect((await execute(['convert', '.spectral.yaml'], cwd)).err).toMatch(
      /Verified on 6 documents \(the built-in samples: give documents to verify on yours\) and/,
    );
  });

  it('writes TypeScript with --emit ts: the module beside aspec-lint.yaml, printed after it, each refused when it exists', async () => {
    const cwd = tree({ '.spectral.yaml': SPECTRAL, 'api.yaml': API });
    const printed = await execute(['convert', '.spectral.yaml', '--emit', 'ts', 'api.yaml'], cwd);
    expect(printed.status).toBe(0);
    expect(printed.out).toMatch(
      /own-title: \{ module: \.\/aspec-lint\.rules\.ts \}\n[^]*\n\/\/ aspec-lint\.rules\.ts\n\/\/ aspec lint rules/,
    );
    expect(printed.err).toMatch(/own-title +\.spectral\.yaml +tree +exact +aspec-lint\.rules\.ts /);
    const written = await execute(['convert', '.spectral.yaml', '--emit', 'ts', '--write', 'api.yaml'], cwd);
    expect(written.out).toMatch(/^Wrote aspec-lint\.yaml, aspec-lint\.rules\.ts\n/);
    expect(readFileSync(join(cwd, 'aspec-lint.rules.ts'), 'utf8')).toMatch(/export const ownTitle = defineRule\(/);
    rmSync(join(cwd, 'aspec-lint.yaml'));
    const again = await execute(['convert', '.spectral.yaml', '--emit', 'ts', '--write'], cwd);
    expect(again.err).toMatch(/aspec-lint\.rules\.ts exists: use --force/);
    expect((await execute(['convert', '.spectral.yaml', '--emit', 'ts', '--write', '--force'], cwd)).status).toBe(0);
    expect(convertArguments(['convert', '--emit', 'ts'])).toMatchObject({ emit: 'ts' });
    expect(convertArguments(['convert'])).toMatchObject({ emit: 'yaml' });
  });

  it('does not verify ESLint configurations', async () => {
    const cwd = tree({ '.eslintrc.json': JSON.stringify({ extends: ['plugin:@graphql-eslint/schema-recommended'] }) });
    const json = await execute(['convert', '.eslintrc.json', '--json'], cwd);
    expect(json.status).toBe(0);
    expect(JSON.parse(json.out)).not.toHaveProperty('verification');
  });

  it('finds the configuration in the working directory and passes ignore files', async () => {
    const cwd = tree({ '.spectral.yaml': SPECTRAL, 'api.yaml': API, '.ignore.yaml': '{}\n' });
    const found = await execute(['convert', '--ignore-file', '.ignore.yaml', '-r', '.spectral.yaml', 'api.yaml'], cwd);
    expect(found.status).toBe(0);
    const discovered = await execute(['convert'], cwd);
    expect(discovered.out).toMatch(/converted from \.spectral\.yaml/);
  });

  it('reports usage errors and missing documents', async () => {
    const cwd = tree({ '.spectral.yaml': SPECTRAL });
    expect((await execute(['convert', '--help'], cwd)).out).toBe(`${convertHelp()}\n`);
    const unknown = await execute(['convert', '--bogus'], cwd);
    expect(unknown).toMatchObject({ status: 2 });
    expect(unknown.err).toMatch(/Unknown arguments: bogus/);
    expect((await execute(['convert', '--from', 'x'], cwd)).err).toMatch(/Invalid values/);
    const missing = await execute(['convert', '.spectral.yaml', 'nothing/*.yaml'], cwd);
    expect(missing.status).toBe(2);
    expect(missing.err).toMatch(/No files found to verify with/);
  });

  it('parses arguments: the configuration, documents, dialect and options', () => {
    expect(
      convertArguments(['convert', 'a.yaml', 'b.yaml', '--from', 'spectral', '--accept', 'approximate']),
    ).toMatchObject({
      file: 'a.yaml',
      documents: ['b.yaml'],
      from: 'spectral',
      acceptApproximate: true,
      mutations: true,
    });
    expect(convertArguments(['convert', 'b.yaml', '-r', 'a.yaml'])).toMatchObject({
      file: 'a.yaml',
      documents: ['b.yaml'],
    });
    expect(convertArguments(['convert'])).toMatchObject({
      file: undefined,
      from: 'auto',
      acceptApproximate: false,
    });
  });

  it('exits 1 on differences and lists them', () => {
    const result = {
      code: 'r',
      message: 'm',
      path: [],
      severity: 1,
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      pointer: '/a',
    } as const;
    const differing: ConvertRun = {
      file: 'aspec-lint.yaml',
      text: '',
      sources: [],
      rules: [
        {
          rule: 'r',
          source: 's',
          route: 'tree',
          fidelity: 'exact',
          output: 'aspec-lint.yaml',
          verified: {
            documents: 1,
            results: 1,
            mutations: 0,
            fired: 0,
            differences: [{ side: 'original', result }],
          },
        },
      ],
      definitions: {},
      targets: [],
      notes: ['a note'],
      verification: {
        documents: 1,
        mutations: 1,
        original: 1,
        converted: 1,
        differences: [
          { side: 'original', result },
          { side: 'converted', result, mutation: 'r: remove #/a' },
        ],
        rules: new Map(),
      },
    };
    const command = convertArguments(['convert']);
    if ('message' in command) throw new Error(command.message);
    expect(statusOf(differing, command)).toBe(1);
    const report = conversionReport(differing);
    expect(report).toMatch(/1 docs, 1 results 1 differ/);
    expect(report).toMatch(/ {2}- r \/a m\n {2}\+ r \/a m \(r: remove #\/a\)\nNote: a note\n$/);
    const { verification: _verification, ...unverified } = differing;
    expect(statusOf(unverified, command)).toBe(0);
    expect(conversionReport(unverified)).toMatch(/Not verified: aspec lint does not run ESLint/);
    if (_verification === undefined) throw new Error('verified');
    expect(conversionReport({ ...differing, verification: { ..._verification, corpus: 'apis' } })).toMatch(
      /Verified on 1 documents \(the configuration's apis\) and 1 mutations/,
    );
  });
});

describe('aspec lint migrate --native', () => {
  it('converts the custom rules through the converter', async () => {
    const cwd = tree({
      '.spectral.yaml': `extends: [[spectral:oas, off]]\n${SPECTRAL}`,
      'api.yaml': API,
    });
    const { status, out, err } = await execute(['migrate', '--native', 'api.yaml'], cwd);
    expect(status).toBe(0);
    expect(out).toMatch(/own-title:\n {4}severity: warn\n {4}dialect: spectral/);
    expect(err).toMatch(
      /Custom rules through aspec lint convert:\n {2}own-title: exact, a native tree rule\n {2}own-keys: not convertible, kept: a key match/,
    );
    expect(err).toMatch(/Compared on 1 documents/);
  });
});
