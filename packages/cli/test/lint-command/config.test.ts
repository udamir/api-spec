import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ConfigReport, ReportSetting } from '@api-spec/lint/internal';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { commandOf } from '../../src/lint-command/command.ts';
import { configJson, configText } from '../../src/lint-command/config.ts';
import type { CliIO } from '../../src/lint-command/io.ts';
import { run } from '../../src/lint-command/run.ts';
import { configHelp } from '../../src/lint-command/usage.ts';

let base = '';

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'aspec-lint-config-')));
  const files: Record<string, string> = {
    'both/.spectral.yaml': 'extends: spectral:oas\nrules:\n  info-contact: off\n',
    'both/redocly.yaml': 'rules:\n  info-contact: error\n',
    'both/doc.yaml': "openapi: 3.1.0\ninfo:\n  title: t\n  version: '1'\npaths: {}\n",
    'none/doc.yaml': 'openapi: 3.1.0\n',
    'native/aspec-lint.yaml': 'extends: [aspec:recommended]\nrules:\n  info-contact: error\n',
    'bad/redocly.yaml': 'extends: [nope]\n',
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(base, name)), { recursive: true });
    writeFileSync(join(base, name), text);
  }
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

const execute = async (argv: string[], cwd: string) => {
  const recorded = { status: -1, out: '', err: '' };
  const io: CliIO = {
    cwd,
    stdinIsTTY: true,
    color: false,
    errorColor: false,
    env: { ASPEC_LINT_CACHE_DIR: join(base, '.cache') },
    stdout: (text) => {
      recorded.out += text;
      return Promise.resolve();
    },
    stderr: (text) => {
      recorded.err += text;
      return Promise.resolve();
    },
    readStdin: () => Promise.resolve(''),
    writeFile: () => Promise.resolve(),
  };
  recorded.status = await run(argv, io);
  return recorded;
};

describe('config print', () => {
  it('parses its arguments', () => {
    expect(commandOf(['config', 'print'], true)).toEqual({ kind: 'config', ruleset: undefined, json: false });
    expect(commandOf(['config', 'print', '-r', 'x.yaml', '--json'], true)).toEqual({
      kind: 'config',
      ruleset: 'x.yaml',
      json: true,
    });
    expect(commandOf(['config', '--help'], true)).toEqual({ kind: 'help', text: configHelp() });
    expect(commandOf(['config'], true)).toMatchObject({ kind: 'usage', message: 'Missing command: print' });
    expect(commandOf(['config', 'show', 'x'], true)).toMatchObject({
      kind: 'usage',
      message: 'Unknown command: show x',
    });
    expect(commandOf(['config', 'print', '--nope'], true)).toMatchObject({ message: 'Unknown argument: nope' });
  });

  it('names the configuration files their tools read', async () => {
    const text = await execute(['config', 'print'], join(base, 'both'));
    expect(text).toMatchObject({
      status: 0,
      out: 'Configuration files their tools read: .spectral.yaml, redocly.yaml\n',
    });
    const json = await execute(['config', 'print', '--json', '--ruleset', 'redocly.yaml'], join(base, 'both'));
    expect(JSON.parse(json.out)).toEqual({ toolFiles: [join(base, 'both/redocly.yaml')] });
  });

  it('prints the settings of an aspec-lint.yaml, as JSON too', async () => {
    const text = await execute(['config', 'print'], join(base, 'native'));
    expect(text.status).toBe(0);
    expect(text.out).toContain('Configuration: aspec-lint.yaml');
    const json = await execute(['config', 'print', '--json'], join(base, 'native'));
    expect(JSON.parse(json.out)).toMatchObject({ file: join(base, 'native/aspec-lint.yaml') });
  });

  it('says when no configuration file applies, and fails on an invalid one', async () => {
    expect(await execute(['config', 'print'], join(base, 'none'))).toMatchObject({
      status: 0,
      out: expect.stringContaining('No configuration file'),
    });
    expect(await execute(['config', 'print', '-r', 'missing.yaml'], join(base, 'none'))).toMatchObject({ status: 3 });
    expect(await execute(['config', 'print'], join(base, 'bad'))).toMatchObject({
      status: 2,
      err: expect.stringContaining('Invalid config nope'),
    });
  });
});

const setting = (file: string, more: Partial<ReportSetting> = {}): ReportSetting => ({
  file,
  pointer: '/rules/x',
  scoped: false,
  severity: 'warn',
  options: null,
  ...more,
});

describe('configText', () => {
  it('shows the files, each rule with its options and settings, custom rules and tools', () => {
    const report: ConfigReport = {
      file: '/w/aspec-lint.yaml',
      files: ['/w/aspec-lint.yaml', 'https://example.com/r.yaml'],
      rules: [
        { rule: 'r-plain', severity: 'error', options: {}, settings: [] },
        {
          rule: 'r-set',
          severity: 'warn',
          options: { a: 1 },
          settings: [
            setting('/w/aspec-lint.yaml', { options: { a: 1 } }),
            setting('/w/a.yaml', { scoped: true, severity: 'off', options: {} }),
          ],
        },
      ],
      custom: [{ name: 'mine', file: '/w/aspec-lint.yaml' }],
      tools: ['/w/.spectral.yaml'],
    };
    expect(configText(report, '/w'))
      .toBe(`Configuration: aspec-lint.yaml (files read: aspec-lint.yaml, https://example.com/r.yaml)

r-plain: error
r-set: warn {"a":1}
  aspec-lint.yaml#/rules/x: warn {"a":1}
  a.yaml#/rules/x: off (scoped)

Custom rules: mine (aspec-lint.yaml)

Tool configurations: .spectral.yaml
`);
    expect(configText({ file: null, files: ['/w'], rules: [], custom: [], tools: [] }, '/w')).toBe(
      'Configuration: none (files read: /w)\n\n',
    );
    expect(JSON.parse(configJson(report))).toEqual(report);
  });
});
