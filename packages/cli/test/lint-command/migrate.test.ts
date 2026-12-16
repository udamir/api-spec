// `aspec lint migrate` and `aspec lint --ignore-file` in process over a recording `CliIO`.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vite-plus/test';
import type { CliIO } from '../../src/lint-command/io.ts';
import { run } from '../../src/lint-command/run.ts';
import { migrateHelp } from '../../src/lint-command/usage.ts';

const dirs: string[] = [];

const tree = (files: Readonly<Record<string, string>>): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aspec-lint-cli-migrate-')));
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
    expect(err).toBe('Migrated .spectral.yaml (spectral): imported unchanged, results stay the same\n');
    const both = tree({
      '.spectral.yaml': 'extends: [spectral:oas]\nrules:\n  info-contact: error\n',
      'redocly.yaml': 'rules:\n  info-contact: warn\n',
    });
    expect((await execute(['migrate'], both)).err).toBe(
      'Migrated .spectral.yaml (spectral), redocly.yaml (redocly): imported unchanged, results stay the same\n',
    );
  });

  it('--native converts the files found, keeping the rest running, and verifies on documents', async () => {
    const cwd = tree({ '.spectral.yaml': SPECTRAL, 'api.yaml': API });
    const { status, out, err } = await execute(['migrate', '--native'], cwd);
    expect(status).toBe(0);
    expect(out).toMatch(/^# Converted by aspec lint convert from \.spectral\.yaml\n/);
    expect(err).toMatch(/own-title +\.spectral\.yaml +declarative +own-title\n/);
    const own = tree({
      'rules.yaml': 'rules:\n  r:\n    given: $.info.title^\n    then: { function: truthy }\n',
      'api.yaml': API,
    });
    const kept = await execute(['migrate', '--native', '-r', 'rules.yaml', '--json'], own);
    expect(kept.status).toBe(0);
    expect(JSON.parse(kept.out)).toMatchObject({
      config: { extends: [['rules.yaml', 'off']] },
      totals: { imported: 1 },
    });
    const verified = await execute(['migrate', '--native', '-r', 'rules.yaml', 'api.yaml'], own);
    expect(verified.err).toContain('Verified on 1 documents:\n');
  });

  it('names the ignore files given, not the ignore file a tool reads itself', async () => {
    const cwd = tree({ 'redocly.yaml': 'extends: [recommended]\n', '.redocly.lint-ignore.yaml': '{}\n' });
    const { err } = await execute(['migrate', '--from', 'redocly'], cwd);
    expect(err).not.toContain('Ignore files:');
    expect((await execute(['migrate', '-r', 'redocly.yaml', '--ignore-file', 'accepted.yaml'], cwd)).err).toContain(
      'Ignore files: accepted.yaml\n',
    );
  });

  it('--native honours --from and --ignore-file', async () => {
    const cwd = tree({
      '.spectral.yaml': SPECTRAL,
      'redocly.yaml': 'extends: []\nrules:\n  operation-summary: error\n',
      'rules.yaml': 'rules:\n  operation-summary: warn\n',
    });
    const redocly = await execute(
      ['migrate', '--native', '--from', 'redocly', '--ignore-file', 'accepted.yaml', '--json'],
      cwd,
    );
    expect(redocly.status).toBe(0);
    const parsed = JSON.parse(redocly.out) as { inputs: unknown; config: unknown };
    expect(parsed.inputs).toEqual([{ file: 'redocly.yaml', tool: 'redocly' }]);
    expect(parsed.config).toMatchObject({ ignoreFiles: ['accepted.yaml'] });
    const spectral = JSON.parse((await execute(['migrate', '--native', '--from', 'spectral', '--json'], cwd)).out) as {
      inputs: unknown;
    };
    expect(spectral.inputs).toEqual([{ file: '.spectral.yaml', tool: 'spectral' }]);
    const given = JSON.parse(
      (await execute(['migrate', '--native', '--from', 'redocly', '-r', 'rules.yaml', '--json'], cwd)).out,
    ) as { inputs: unknown };
    expect(given.inputs).toEqual([{ file: 'rules.yaml', tool: 'redocly' }]);
    const vacuum = await execute(['migrate', '--native', '--from', 'vacuum'], cwd);
    expect(vacuum).toMatchObject({ status: 2, err: 'vacuum rulesets are not discovered: give the ruleset file\n' });
    const ruleset = JSON.parse(
      (await execute(['migrate', '--native', '--from', 'vacuum', '-r', 'rules.yaml', '--json'], cwd)).out,
    ) as { inputs: unknown };
    expect(ruleset.inputs).toEqual([{ file: 'rules.yaml', tool: 'spectral' }]);
  });

  it('--native --write writes aspec-lint.yaml', async () => {
    const cwd = tree({ '.spectral.yaml': SPECTRAL });
    const written = await execute(['migrate', '--native', '--write'], cwd);
    expect(written.status).toBe(0);
    expect(written.err).toMatch(/Wrote aspec-lint\.yaml\n$/);
    expect(readFileSync(join(cwd, 'aspec-lint.yaml'), 'utf8')).toMatch(/^# Converted by aspec lint convert/);
    expect((await execute(['migrate', '--native', '--write'], cwd)).status).toBe(2);
  });

  it('--write writes aspec-lint.yaml (--force replaces one) and reports on stdout', async () => {
    const cwd = tree({ 'redocly.yaml': 'extends: [minimal]\n' });
    const written = await execute(['migrate', '--write'], cwd);
    expect(written.status).toBe(0);
    expect(readFileSync(join(cwd, 'aspec-lint.yaml'), 'utf8')).toContain('import:\n  - redocly.yaml\n');
    expect(written.out).toMatch(/^Wrote aspec-lint\.yaml\nMigrated redocly\.yaml \(redocly\)/);
    const again = await execute(['migrate', '--write'], cwd);
    expect(again).toMatchObject({ status: 2, err: 'aspec-lint.yaml exists: use --force to replace it\n' });
    expect((await execute(['migrate', '--write', '--force'], cwd)).status).toBe(0);
  });

  it('--json prints the migration', async () => {
    const cwd = tree({
      '.spectral.yaml': 'extends: [spectral:oas]\n',
      'redocly.yaml': 'extends: [minimal]\n',
    });
    const { out } = await execute(['migrate', '--json', '--ignore-file', 'i.yaml'], cwd);
    const parsed = JSON.parse(out) as { config: unknown; written: boolean };
    expect(parsed.config).toMatchObject({ import: ['.spectral.yaml', 'redocly.yaml'], ignoreFiles: ['i.yaml'] });
    expect(parsed.written).toBe(false);
  });

  it('fails as the vendor configuration does, and on documents without --native', async () => {
    const empty = tree({ 'readme.md': '' });
    const none = await execute(['migrate'], empty);
    expect(none.status).toBe(2);
    expect(none.err).toContain('no Spectral or Redocly configuration found');
    const cwd = tree({ '.spectral.yaml': 'rules: {}\n' });
    const documents = await execute(['migrate', 'api.yaml'], cwd);
    expect(documents.status).toBe(2);
    expect(documents.err).toMatch(/Documents verify a conversion: give them with --native\n$/);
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

describe('aspec lint --ignore-file', () => {
  it('reads the ignore files given instead of those found', async () => {
    const cwd = tree({
      'redocly.yaml': 'rules:\n  info-contact: error\n',
      'api.yaml': API,
      'other-ignore.yaml': "api.yaml:\n  info-contact:\n    - '#/info/contact'\n",
    });
    const plain = await execute(['lint', 'api.yaml', '-f', 'json', '-q'], cwd);
    expect(plain.out).toContain('"code": "info-contact"');
    const ignored = await execute(['lint', 'api.yaml', '-f', 'json', '-q', '--ignore-file', 'other-ignore.yaml'], cwd);
    expect(ignored.out).not.toContain('"code": "info-contact"');
  });
});
