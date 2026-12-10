import { readFile } from 'node:fs/promises';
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
  base = realpathSync(mkdtempSync(join(tmpdir(), 'fast-lint-config-')));
  const files: Record<string, string> = {
    'both/.spectral.yaml': 'extends: spectral:oas\nrules:\n  info-contact: off\n',
    'both/redocly.yaml': 'rules:\n  info-contact: error\n',
    'both/doc.yaml': "openapi: 3.1.0\ninfo:\n  title: t\n  version: '1'\npaths: {}\n",
    'none/doc.yaml': 'openapi: 3.1.0\n',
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
    width: undefined,
    env: { FAST_LINT_CACHE_DIR: join(base, '.cache') },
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

  it('prints the merged configuration of vendor files found together', async () => {
    const text = await execute(['config', 'print'], join(base, 'both'));
    expect(text.status).toBe(0);
    expect(text.out).toContain(
      'Configuration (vendor files without an order): .spectral.yaml (spectral), redocly.yaml (redocly)',
    );
    expect(text.out).toContain(
      'info-contact oas2, oas3_0, oas3_1, oas3_2: error as info-contact [native] from .spectral.yaml + redocly.yaml (explicit)',
    );
    expect(text.out).toContain('    .spectral.yaml: off as info-contact [spectral] (explicit)');
    expect(text.out).toContain('Note: ');
    const json = await execute(['config', 'print', '--json', '--ruleset', 'redocly.yaml'], join(base, 'both'));
    expect((JSON.parse(json.out) as ConfigReport).layers).toEqual([
      { file: join(base, 'both/redocly.yaml'), dialect: 'redocly' },
    ]);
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

  it('prints notes before linting unless quiet', async () => {
    const noisy = await execute(['lint', 'doc.yaml', '--no-cache'], join(base, 'both'));
    expect(noisy.err).toContain('Note: 1 rules are set differently by .spectral.yaml, redocly.yaml');
    const quiet = await execute(['lint', 'doc.yaml', '--no-cache', '-q'], join(base, 'both'));
    expect(quiet.err).toBe('');
  });
});

const setting = (layer: string, more: Partial<ReportSetting> = {}): ReportSetting => ({
  layer,
  enabled: true,
  severity: 'warn',
  id: 'x',
  profile: 'redocly',
  strength: 'explicit',
  options: {},
  ...more,
});

describe('configText', () => {
  it('shows facets, options, disabled settings, custom rules and every decision', () => {
    const decisions = ['single', 'same', 'explicit', 'precedence', 'native'] as const;
    const report: ConfigReport = {
      layers: [{ file: '/w/aspec-lint.yaml', dialect: 'native' }],
      ordered: true,
      rules: decisions.map((decision) => ({
        rule: `r-${decision}`,
        versions: ['oas2'],
        facet: decision === 'single' ? 'f' : null,
        decision,
        winner: setting('https://example.com/r.yaml', { options: { a: 1 } }),
        settings: [setting('/w/a.yaml', { enabled: false })],
      })),
      custom: [{ name: 'mine', layer: '/w/aspec-lint.yaml' }],
      notes: ['n'],
    };
    expect(configText(report, '/w')).toBe(`Configuration (highest precedence first): aspec-lint.yaml (native)

r-single (f) oas2: warn as x [redocly] {"a":1} from https://example.com/r.yaml (explicit)
r-same oas2: warn as x [redocly] {"a":1} from https://example.com/r.yaml (explicit)
  same setting in every file:
    a.yaml: off as x [redocly] (explicit)
r-explicit oas2: warn as x [redocly] {"a":1} from https://example.com/r.yaml (explicit)
  an explicit setting wins over presets:
    a.yaml: off as x [redocly] (explicit)
r-precedence oas2: warn as x [redocly] {"a":1} from https://example.com/r.yaml (explicit)
  the file with the higher precedence wins:
    a.yaml: off as x [redocly] (explicit)
r-native oas2: warn as x [redocly] {"a":1} from https://example.com/r.yaml (explicit)
  set differently by several files: the native rule runs once, at the stricter severity:
    a.yaml: off as x [redocly] (explicit)

Custom rules: mine (aspec-lint.yaml)
Note: n
`);
    expect(
      configText({ ...report, rules: [], custom: [], notes: [], layers: [{ file: '/w', dialect: 'spectral' }] }, '/w'),
    ).toBe('Configuration (highest precedence first): /w (spectral)\n\n');
    expect(JSON.parse(configJson(report))).toEqual(report);
  });
});
