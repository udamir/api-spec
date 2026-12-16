import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { commandOf } from '../../src/lint-command/command.ts';
import { explainArguments, explanationText } from '../../src/lint-command/explain.ts';
import type { CliIO } from '../../src/lint-command/io.ts';
import { run } from '../../src/lint-command/run.ts';
import { explainHelp, mainHelp } from '../../src/lint-command/usage.ts';

let base = '';

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'aspec-lint-explain-cli-')));
  const files: Record<string, string> = {
    'none/doc.yaml': 'openapi: 3.1.0\n',
    'native/aspec-lint.yaml':
      "extends: [aspec:recommended]\nrules:\n  operation-summary: error\n  path-segment-casing: { severity: warn, options: { casing: snake } }\n  own:\n    on: Api\n    then: { property: name, defined: true }\noverrides:\n  - files: ['*.yaml']\n    rules: { operation-summary: off }\n",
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

describe('explain arguments', () => {
  it('takes a rule id, --ruleset and --json', () => {
    expect(commandOf(['explain', 'info-contact'], true)).toEqual({
      kind: 'explain',
      id: 'info-contact',
      ruleset: undefined,
      json: false,
    });
    expect(explainArguments(['explain', 'x', '-r', 'spectral:oas', '--json'])).toEqual({
      kind: 'explain',
      id: 'x',
      ruleset: 'spectral:oas',
      json: true,
    });
    expect(commandOf(['explain', '--help'], true)).toEqual({ kind: 'help', text: explainHelp() });
    expect(commandOf(['explain'], true)).toEqual({ kind: 'usage', help: explainHelp(), message: 'Missing rule id' });
    expect(explainArguments(['explain', 'a', 'b'])).toEqual({ message: 'Unknown arguments: b' });
    expect(explainArguments(['explain', 'a', '--nope'])).toEqual({ message: 'Unknown arguments: nope' });
    expect(mainHelp()).toContain('aspec lint explain <rule-id>');
  });
});

describe('explain', () => {
  it('explains a rule under the default ruleset', async () => {
    const result = await execute(['explain', 'tag-description'], join(base, 'none'));
    expect(result.status).toBe(0);
    expect(result.out.split('\n')).toEqual([
      'tag-description: Every tag has a description',
      'Category: docs',
      'API types: openapi, asyncapi',
      expect.any(String),
      'Default severity: warn',
      'Presets: aspec:all',
      'Configuration: none, the default aspec:recommended',
      '  runs as: off',
      'Documentation: docs/rules/tag-description.md',
      '',
    ]);
  });

  it('shows the settings of an aspec-lint.yaml, with options, and its own rules', async () => {
    const cwd = join(base, 'native');
    const summary = await execute(['explain', 'operation-summary'], cwd);
    expect(summary.out).toContain(
      'Configuration: aspec-lint.yaml\n  runs as: error\n  aspec-lint.yaml /extends/0: extends aspec:recommended\n  aspec-lint.yaml /rules/operation-summary: error\n  aspec-lint.yaml /overrides/0/rules/operation-summary: off (some documents)\n',
    );
    const casing = await execute(['explain', 'path-segment-casing'], cwd);
    expect(casing.out).toContain(
      '  casing: string, default "kebab" (flat, camel, pascal, kebab, snake, upper-kebab, upper-snake): ',
    );
    expect(casing.out).toContain('  runs as: warn {"casing":"snake"}\n');
    expect(casing.out).toContain('/rules/path-segment-casing: warn {"casing":"snake"}\n');
    expect((await execute(['explain', 'own'], cwd)).out).toBe(
      'own: a rule of the configuration, defined in aspec-lint.yaml\n',
    );
  });

  it('shows a setting of options alone', () => {
    const rule = {
      id: 'x',
      summary: 's',
      category: 'design',
      pack: 'security',
      families: ['openapi'],
      versions: ['oas3_1'],
      presets: [],
      severity: 'error',
      options: [{ name: 'o', type: 'boolean', default: false, summary: 'o', values: null }],
      configuration: {
        kind: 'builtin' as const,
        sources: ['aspec:security'],
        severity: 'error',
        options: {},
        settings: [
          { file: '/w/a.yaml', pointer: '', preset: null, severity: null, options: { o: true }, scoped: false },
          {
            file: 'https://example.com/r.yaml',
            pointer: '/rules/x',
            preset: null,
            severity: 'warn',
            options: null,
            scoped: false,
          },
        ],
      },
      documentation: 'docs/rules/x.md',
    };
    const text = explanationText({ query: 'x', rules: [rule], custom: [] }, '/w');
    expect(text).toContain('Category: design; pack security\n');
    expect(text).toContain('  o: boolean, default false: o\n');
    expect(text).toContain(
      'Presets: none\nConfiguration: aspec:security\n  runs as: error\n  a.yaml /: options {"o":true}\n  https://example.com/r.yaml /rules/x: warn\n',
    );
  });

  it('explains rules of packs, protobuf and built-in rulesets, as JSON too', async () => {
    const cwd = join(base, 'none');
    expect((await execute(['explain', 'security-scheme-no-http-basic'], cwd)).out).toContain(
      'Category: security; pack security',
    );
    const proto = await execute(['explain', 'field-name-snake'], cwd);
    expect(proto.out).toContain('API types: protoapi');
    const json = await execute(['explain', 'operation-summary', '--ruleset', 'aspec:all', '--json'], cwd);
    expect(JSON.parse(json.out)).toMatchObject({
      query: 'operation-summary',
      rules: [{ configuration: { kind: 'builtin', sources: ['aspec:all'], severity: 'warn' } }],
    });
  });

  it('fails on an unknown rule', async () => {
    const result = await execute(['explain', 'no-such-rule'], join(base, 'none'));
    expect(result.status).toBe(2);
    expect(result.err).toContain('Unknown rule "no-such-rule"');
  });
});
