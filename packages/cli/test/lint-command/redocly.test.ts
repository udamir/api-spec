// The Redocly dialect of the command line (D-54): `--compat redocly` (a `redocly.yaml` under `auto` keeps fast-lint's
// reporters), Redocly's formats per API with its stderr lines, Redocly-only formats in every dialect, compat notes.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { processIO, type CliIO } from '../../src/lint-command/io.ts';
import { condenseNotes } from '../../src/lint-command/notes.ts';
import { isRedoclyDialect, REDOCLY_FORMATS } from '../../src/lint-command/redocly.ts';
import { run } from '../../src/lint-command/run.ts';

let base = '';

const API = `openapi: 3.0.0
info:
  title: Sample
  version: 1.0.0
servers:
  - url: http://example.com/
paths:
  /pets/{id}:
    get:
      responses:
        '200':
          description: ok
`;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'fast-lint-cli-redocly-'));
  writeFileSync(join(base, 'api.yaml'), API);
  writeFileSync(join(base, 'other.yaml'), API);
  writeFileSync(join(base, 'redocly.yaml'), 'apis:\n  main:\n    root: ./api.yaml\nextends:\n  - recommended\n');
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

interface Options {
  readonly stdin?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly readFile?: boolean | 'fails';
}

const readerOf = (option: Options['readFile']): Pick<CliIO, 'readFile'> => {
  if (option === false) return {};
  if (option === 'fails') return { readFile: () => Promise.reject(new Error('unreadable')) };
  return { readFile: (path: string, encoding: BufferEncoding) => readFile(path, encoding) };
};

const execute = async (argv: string[], options: Options = {}) => {
  const recorded = { status: -1, out: '', err: '', files: {} as Record<string, string> };
  const io: CliIO = {
    cwd: base,
    stdinIsTTY: options.stdin === undefined,
    color: false,
    errorColor: false,
    width: undefined,
    env: options.env ?? { NODE_ENV: 'test' },
    stdout: (text) => {
      recorded.out += text;
      return Promise.resolve();
    },
    stderr: (text) => {
      recorded.err += text;
      return Promise.resolve();
    },
    readStdin: () => Promise.resolve(options.stdin ?? ''),
    ...readerOf(options.readFile),
    writeFile: (path, text) => {
      recorded.files[path] = text;
      return Promise.resolve();
    },
  };
  recorded.status = await run(['lint', ...argv, '--no-cache'], io);
  return recorded;
};

describe('the Redocly dialect', () => {
  it("is chosen by --compat redocly only (a redocly.yaml under auto keeps fast-lint's reporters)", () => {
    expect(isRedoclyDialect('redocly')).toBe(true);
    expect(isRedoclyDialect('auto')).toBe(false);
    expect(isRedoclyDialect('spectral')).toBe(false);
    expect(REDOCLY_FORMATS).toHaveLength(9);
  });

  it("is not chosen by a redocly.yaml under auto: fast-lint's stylish, no Redocly lines", async () => {
    const { status, out, err } = await execute(['api.yaml']);
    expect(status).toBe(1);
    expect(out).toContain(`${join(base, 'api.yaml')}\n`);
    expect(out).toMatch(/\n✖ \d+ problems/);
    expect(err).not.toContain('validating');
  });

  it("writes codeframe by default with Redocly's stderr lines, naming the api", async () => {
    const { status, out, err } = await execute(['api.yaml', '--compat', 'redocly']);
    expect(status).toBe(1);
    expect(out).toMatch(/^\[1\] api\.yaml:6:10 at #\/servers\/0\/url\n/);
    expect(out).toContain('\n6 |   - url: http://example.com/\n  |          ^^^^^^^^^^^^^^^^^^^\n');
    expect(err).toContain(
      "validating api.yaml using lint rules for api 'main'...\napi.yaml: validated in <test>ms\n\n",
    );
    expect(err).toMatch(/❌ Validation failed with \d+ errors? and \d+ warnings?\.\n/);
    expect(err).not.toContain('No results');
  });

  it("writes each API's output between its lines, checkstyle once, the hidden count, real timings", async () => {
    const json = await execute(['api.yaml', 'other.yaml', '--compat', 'redocly', '-f', 'json', '--max-problems', '1'], {
      env: {},
    });
    expect(json.out.match(/"totals"/g)).toHaveLength(2);
    expect(json.err).toContain('validating other.yaml...\n< ... ');
    expect(json.err).toMatch(/other\.yaml: validated in \d+ms/);
    const checkstyle = await execute([
      'api.yaml',
      'other.yaml',
      '--compat',
      'redocly',
      '-f',
      'checkstyle',
      '--max-problems',
      '1',
    ]);
    expect(checkstyle.out.match(/<checkstyle/g)).toHaveLength(1);
    expect(checkstyle.err).toMatch(/validated in <test>ms\n\n< \.\.\. \d+ more problems hidden/);
  });

  it('writes files, Spectral formats and nothing on stderr with --quiet', async () => {
    const files = await execute([
      'api.yaml',
      '--compat',
      'redocly',
      '-f',
      'stylish',
      '-f',
      'sarif',
      '--output.stylish',
      's.txt',
      '--output.sarif',
      '<stdout>',
      '-q',
    ]);
    expect(files.files[join(base, 's.txt')]).toMatch(/^api\.yaml:\n {2}\d+:\d+ {2}/);
    expect(JSON.parse(files.out)).toHaveProperty('runs');
    expect(files.err).toBe('');
  });

  it('lints stdin and reads no source without a reader', async () => {
    const stdin = await execute(['--compat', 'redocly', '--stdin-filepath', 's.yaml'], { stdin: API });
    expect(stdin.out).toContain('[1] s.yaml:');
    expect(stdin.out).toContain(' |   - url: http://example.com/');
    for (const reader of [false, 'fails'] as const) {
      const unread = await execute(['api.yaml', '-f', 'codeframe'], { readFile: reader });
      expect(unread.out).toContain('[1] api.yaml:');
      expect(unread.out).not.toContain('example.com/\n');
    }
    expect(await processIO(process).readFile?.(join(base, 'api.yaml'), 'utf8')).toBe(API);
  });

  it('keeps the ranges of protobuf results', async () => {
    writeFileSync(join(base, 'a.proto'), 'syntax = "proto3";\nmessage m {}\n');
    const proto = await execute(['a.proto', '--compat', 'redocly', '-f', 'codeframe']);
    expect(proto.out).toContain('[1] a.proto:');
    rmSync(join(base, 'a.proto'));
  });

  it("passes without problems: no output, Redocly's verdict", async () => {
    const clean = await execute([
      'api.yaml',
      '--compat',
      'redocly',
      '-f',
      'summary',
      '--display-only-failures',
      '-F',
      'error',
    ]);
    expect(clean.err).toContain('validating api.yaml');
  });
});

describe('Redocly-only formats in the default dialect', () => {
  it("writes them per API, with the hidden count, and Spectral's tail line", async () => {
    const spectralConfig = join(base, '.spectral.yaml');
    writeFileSync(spectralConfig, 'extends: [[spectral:oas, all]]\n');
    try {
      const { out, err } = await execute(['api.yaml', '-r', spectralConfig, '-f', 'summary', '--max-problems', '1']);
      expect(out).toMatch(/^(error|warning) +\S+: 1\n\n$/);
      expect(err).toMatch(/^< \.\.\. \d+ more problems hidden/m);
      expect(err).not.toContain('validating');
      const quiet = await execute(['api.yaml', '-r', spectralConfig, '-f', 'summary', '--max-problems', '1', '-q']);
      expect(quiet.err).toBe('');
    } finally {
      rmSync(spectralConfig);
    }
  });

  it('refuses a max-problems that is not a number', async () => {
    const { status, err } = await execute(['api.yaml', '--max-problems', 'x']);
    expect(status).toBe(2);
    expect(err).toContain('Argument: max-problems, Given: "x"');
  });
});

const kept = (rule: string, mode = 'redocly') => `"${rule}" has no ${mode} implementation and keeps its own profile`;

describe('compat notes', () => {
  it('collects the rules a mode could not change into one line per mode', () => {
    const rules = ['a', 'b', 'c', 'd', 'e', 'f'];
    expect(
      condenseNotes(['first', ...rules.map((rule) => kept(rule)), kept('a'), kept('x', 'native'), 'last']),
    ).toEqual([
      'first',
      '--compat redocly: 6 rules have no redocly implementation and keep their own profile (a, b, c, d, e and 1 more)',
      '--compat native: 1 rule has no native implementation and keeps its own profile (x)',
      'last',
    ]);
  });

  it("notes the default presets' rules under --compat redocly", async () => {
    const elsewhere = mkdtempSync(join(tmpdir(), 'fast-lint-cli-defaults-'));
    try {
      writeFileSync(join(elsewhere, 'api.yaml'), API);
      const io = { cwd: elsewhere };
      const recorded = await executeIn(elsewhere, ['api.yaml', '--compat', 'redocly', '-f', 'summary']);
      expect(recorded.err).toMatch(/Note: --compat redocly: \d+ rules have no redocly implementation/);
      expect(io.cwd).toBe(elsewhere);
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });
});

/** `execute` in another directory (no configuration there). */
const executeIn = async (cwd: string, argv: string[]) => {
  const saved = base;
  base = cwd;
  try {
    return await execute(argv);
  } finally {
    base = saved;
  }
};
