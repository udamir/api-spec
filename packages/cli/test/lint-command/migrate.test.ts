// `aspec lint migrate` and `fast-lint lint --ignore-file` in process over a recording `CliIO`.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vite-plus/test';
import type { CliIO } from '../../src/lint-command/io.ts';
import { run } from '../../src/lint-command/run.ts';
import { migrateHelp } from '../../src/lint-command/usage.ts';

const dirs: string[] = [];

const tree = (files: Readonly<Record<string, string>>): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'fast-lint-cli-migrate-')));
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

const SPECTRAL = `extends: [spectral:oas]
rules:
  own-title:
    given: $.info
    then: { field: title, function: truthy }
`;

const API = `openapi: 3.0.3
info:
  title: t
  version: "1"
paths:
  /pets/:
    get:
      responses:
        "200":
          description: ok
`;

describe('aspec lint migrate', () => {
  it('prints aspec-lint.yaml on stdout and what it did on stderr', async () => {
    const cwd = tree({ '.spectral.yaml': SPECTRAL });
    const { status, out, err } = await execute(['migrate'], cwd);
    expect(status).toBe(0);
    expect(out).toContain('import:\n  - .spectral.yaml\n');
    expect(err).toBe(
      'Migrated .spectral.yaml (Spectral): imported unchanged, results stay the same\n' +
        'Custom rules, kept as they are (1):\n  own-title (.spectral.yaml)\n',
    );
    const both = tree({
      '.spectral.yaml': 'extends: [spectral:oas]\nrules:\n  info-contact: error\n',
      'redocly.yaml': 'rules:\n  info-contact: warn\n',
    });
    expect((await execute(['migrate'], both)).err).toContain(
      'Note: 1 rules set differently by the vendor files run natively at the stricter severity (D-55)\n',
    );
  });

  it('--native lists the native rules, the rules left to the vendor and compares the results on documents', async () => {
    const cwd = tree({ '.spectral.yaml': SPECTRAL, 'api.yaml': API });
    const { status, out, err } = await execute(['migrate', '--native', 'api.yaml'], cwd);
    expect(status).toBe(0);
    expect(out).toContain('rules:\n  operation-success-response: warn\n');
    expect(err).toContain('Native rules (');
    expect(err).toContain(
      "  info-contact (warn) ← info-contact; message in aspec lint's wording; also checks async2, async3\n",
    );
    expect(err).toMatch(
      /Compared on 1 documents: \d+ results with the vendor configuration, \d+ with aspec-lint\.yaml/,
    );
    expect(err).toContain('  - oas3-api-servers: 1 differ or only with the vendor configuration\n');
    expect(err).toContain('  + no-empty-servers: 1 differ or only with aspec-lint.yaml\n');
  });

  it('--native names the reason a rule stays with the vendor and the custom functions', async () => {
    const cwd = tree({
      'redocly.yaml': 'extends: [recommended]\noas3_0Rules:\n  info-license: error\n',
      '.redocly.lint-ignore.yaml': '{}\n',
      'rules.yaml': 'functions: [mine]\nrules:\n  r:\n    given: $\n    then: { function: mine }\n',
      'functions/mine.js': 'module.exports = () => []\n',
    });
    const { err } = await execute(['migrate', '--native', '--from', 'redocly'], cwd);
    expect(err).toContain('Ignore files: .redocly.lint-ignore.yaml\n');
    expect(err).toContain('  info-license (info-license): set differently per format version\n');
    const spectral = await execute(['migrate', '-r', 'rules.yaml', '--native'], cwd);
    expect(spectral.err).toContain('  r (rules.yaml): custom functions mine\n');
  });

  it('--write writes aspec-lint.yaml (--force replaces one) and reports on stdout', async () => {
    const cwd = tree({ 'redocly.yaml': 'extends: [minimal]\n', 'api.yaml': API });
    const written = await execute(['migrate', '--write', 'api.yaml'], cwd);
    expect(written.status).toBe(0);
    expect(readFileSync(join(cwd, 'aspec-lint.yaml'), 'utf8')).toContain('import:\n  - redocly.yaml\n');
    expect(written.out).toMatch(/^Wrote aspec-lint\.yaml\nMigrated redocly\.yaml \(Redocly\)/);
    expect(written.out).toMatch(
      /Compared on 1 documents: (\d+) results with the vendor configuration, \1 with aspec-lint\.yaml; \1 identical, 0 more/,
    );
    const again = await execute(['migrate', '--write'], cwd);
    expect(again).toMatchObject({ status: 2, err: 'aspec-lint.yaml exists: use --force to replace it\n' });
    expect((await execute(['migrate', '--write', '--force'], cwd)).status).toBe(0);
  });

  it('--json prints the migration, the comparison goes to stderr', async () => {
    const cwd = tree({
      '.spectral.yaml': 'extends: [spectral:oas]\n',
      'redocly.yaml': 'extends: [minimal]\n',
      'api.yaml': API,
    });
    const { out, err } = await execute(['migrate', '--json', '--ignore-file', 'i.yaml', 'api.yaml'], cwd);
    const parsed = JSON.parse(out) as { config: unknown; written: boolean };
    expect(parsed.config).toMatchObject({ import: ['.spectral.yaml', 'redocly.yaml'], ignoreFiles: ['i.yaml'] });
    expect(parsed.written).toBe(false);
    expect(err).toContain('Compared on 1 documents');
  });

  it('shows at most twenty lines of differences', async () => {
    const api = `openapi: 3.0.3
info: { title: t, version: "1" }
servers: [{ url: "https://example.com/" }]
tags: [{ name: a }, { name: a }]
paths:
  /pets/:
    get:
      parameters:
        - { name: q, in: query, schema: { type: string, enum: [a, a, 1] } }
      responses: { "200": { description: ok } }
components:
  schemas:
    Unused: { type: object }
`;
    const cwd = tree({ '.spectral.yaml': 'extends: [spectral:oas]\n', 'api.yaml': api });
    const { err } = await execute(['migrate', '--native', 'api.yaml'], cwd);
    expect(err).toMatch(/  … \d+ more\n$/);
  });

  it('fails as the vendor configuration does, and when no document matches', async () => {
    const empty = tree({ 'readme.md': '' });
    const none = await execute(['migrate'], empty);
    expect(none.status).toBe(2);
    expect(none.err).toContain('no Spectral or Redocly configuration found');
    const cwd = tree({ '.spectral.yaml': 'rules: {}\n' });
    const missing = await execute(['migrate', 'missing/*.yaml'], cwd);
    expect(missing.status).toBe(2);
    expect(missing.err).toMatch(/No files found to compare\. Please check your file path and try again\n$/);
  });

  it('prints its help and refuses unknown options and values', async () => {
    const cwd = tree({});
    expect(await execute(['migrate', '--help'], cwd)).toMatchObject({ status: 0, out: `${migrateHelp()}\n` });
    expect(await execute(['migrate', '--nope'], cwd)).toMatchObject({
      status: 2,
      err: `${migrateHelp()}\n\nUnknown arguments: nope\n`,
    });
    const invalid = await execute(['migrate', '--from', 'stoplight'], cwd);
    expect(invalid.status).toBe(2);
    expect(invalid.err).toContain(
      'Argument: from, Given: "stoplight", Choices: "auto", "spectral", "redocly", "vacuum"',
    );
  });
});

describe('fast-lint lint --ignore-file', () => {
  it('reads the ignore files given instead of those found', async () => {
    const cwd = tree({
      'redocly.yaml': 'rules:\n  info-contact: error\n',
      'api.yaml': API,
      'vacuum-ignore.yaml': 'info-contact:\n  - "$.info.contact"\n',
    });
    const plain = await execute(['lint', 'api.yaml', '-f', 'json', '-q'], cwd);
    expect(plain.out).toContain('"code": "info-contact"');
    const ignored = await execute(['lint', 'api.yaml', '-f', 'json', '-q', '--ignore-file', 'vacuum-ignore.yaml'], cwd);
    expect(ignored.out).not.toContain('"code": "info-contact"');
  });
});
