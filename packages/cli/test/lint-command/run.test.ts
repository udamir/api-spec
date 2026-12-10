import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { LintResult } from '@api-spec/lint';
import { FORMAT_NAMES } from '@api-spec/lint/reporters';
import { VERSION } from '@api-spec/lint';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import type { CliIO } from '../../src/lint-command/io.ts';
import { run, type RunHooks } from '../../src/lint-command/run.ts';
import { lintHelp, mainHelp } from '../../src/lint-command/usage.ts';

let base = '';

const RULES = `rules:
  title-required:
    description: Info must have a title
    documentationUrl: https://example.com/title
    given: $.info
    severity: error
    then:
      field: title
      function: truthy
  version-hint:
    given: $.info
    severity: hint
    then:
      field: version
      function: falsy
`;

const PROTO = 'syntax = "proto3";\npackage shop.v1;\nmessage Item { string itemName = 1; }\n';

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'fast-lint-run-')));
  const files: Record<string, string> = {
    'rules.yaml': RULES,
    'invalid.yaml': 'rules:\n  x:\n    given: 1\n',
    'throws.js':
      "module.exports = { rules: { boom: { given: '$', then: { function: () => { throw new Error('x') } } } } }",
    'good.yaml': 'openapi: 3.0.3\ninfo:\n  title: t\n',
    'bad.yaml': "openapi: 3.0.3\ninfo:\n  version: '1'\n",
    'hint.yaml': "openapi: 3.0.3\ninfo:\n  title: t\n  version: '1'\n",
    'resolver.js': 'module.exports = {}',
    'ref.yaml': 'openapi: 3.0.3\ninfo:\n  title: t\ncomponents:\n  schemas:\n    A:\n      $ref: ./missing.yaml\n',
    'proto/shop/v1/shop.proto': PROTO,
    'proto/shop/v1/other.proto': 'syntax = "proto3";\npackage shop.v1;\n',
    'discover/.spectral.yaml': RULES,
    'discover/doc.yaml': "openapi: 3.0.3\ninfo:\n  version: '1'\n",
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(base, name)), { recursive: true });
    writeFileSync(join(base, name), text);
  }
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

interface Recorded {
  status: number;
  out: string;
  err: string;
  files: Record<string, string>;
}

interface ExecuteOptions {
  readonly stdin?: string;
  readonly cwd?: string;
  readonly color?: boolean;
  readonly env?: Readonly<Record<string, string>>;
  readonly hooks?: RunHooks;
}

const execute = async (argv: string[], options: ExecuteOptions = {}) => {
  const recorded: Recorded = { status: -1, out: '', err: '', files: {} };
  const io: CliIO = {
    cwd: options.cwd ?? base,
    stdinIsTTY: options.stdin === undefined,
    color: options.color ?? false,
    errorColor: false,
    width: undefined,
    env: options.env ?? { FAST_LINT_CACHE_DIR: join(base, '.cache') },
    stdout: (text) => {
      recorded.out += text;
      return Promise.resolve();
    },
    stderr: (text) => {
      recorded.err += text;
      return Promise.resolve();
    },
    readStdin: () => Promise.resolve(options.stdin ?? ''),
    readFile: (path, encoding) => readFile(path, encoding),
    writeFile: (path, text) => {
      recorded.files[path] = text;
      return Promise.resolve();
    },
  };
  recorded.status = await run(argv, io, options.hooks);
  return recorded;
};

describe('run: help, version, usage', () => {
  it('prints help and the version', async () => {
    expect(await execute(['--help'])).toMatchObject({ status: 0, out: `${mainHelp()}\n` });
    expect(await execute(['lint', '--help'])).toMatchObject({ status: 0, out: `${lintHelp()}\n` });
    expect(await execute(['--version'])).toMatchObject({ status: 0, out: `${VERSION}\n` });
  });

  it('usage errors exit 2 with the help', async () => {
    expect(await execute([])).toMatchObject({ status: 2, err: `${mainHelp()}\n` });
    expect(await execute(['nope'])).toMatchObject({ status: 2, err: `${mainHelp()}\n\nUnknown command: nope\n` });
    expect(await execute(['lint'])).toMatchObject({ status: 2, err: `${lintHelp()}\n\nNo documents provided.\n` });
  });
});

describe('run: lint', () => {
  it("hands the results to the host's hook before writing them", async () => {
    const seen: LintResult[] = [];
    const hooks: RunHooks = { results: (results) => seen.push(...results) };
    const linted = await execute(['lint', 'good.yaml', '-r', 'spectral:oas', '-q', '-f', 'json'], { hooks });
    expect(linted.status).toBe(1);
    expect(seen.length).toBeGreaterThan(0);
    expect(JSON.parse(linted.out)).toHaveLength(seen.length);
  });

  it('exit 1 for results at or above the fail severity, 0 below it', async () => {
    const bad = await execute(['lint', 'bad.yaml', '-r', 'rules.yaml']);
    expect(bad.status).toBe(1);
    expect(bad.out).toContain('title-required');
    expect(bad.out).not.toContain('https://example.com/title');
    const hint = await execute(['lint', 'hint.yaml', '-r', 'rules.yaml', '-F', 'warn']);
    expect(hint.status).toBe(0);
    expect(hint.out).toContain('version-hint');
    expect((await execute(['lint', 'hint.yaml', '-r', 'rules.yaml', '-F', 'hint'])).status).toBe(1);
  });

  it('prints the no-results line unless quiet', async () => {
    expect((await execute(['lint', 'good.yaml', '-r', 'rules.yaml'])).out).toBe(
      "No results with a severity of 'error' found!\n",
    );
    expect((await execute(['lint', 'good.yaml', '-r', 'rules.yaml', '-F', 'info'])).out).toBe(
      "No results with a severity of 'info' or higher found!\n",
    );
    expect(await execute(['lint', 'good.yaml', '-r', 'rules.yaml', '-q'])).toMatchObject({ status: 0, out: '' });
    const filtered = await execute(['lint', 'hint.yaml', '-r', 'rules.yaml', '-D', '-f', 'json']);
    expect(filtered).toMatchObject({ status: 0, out: "[]No results with a severity of 'error' found!\n" });
  });

  it('writes every format to its output, with documentation URLs on request', async () => {
    const argv = ['lint', 'bad.yaml', '-r', 'rules.yaml', '-f', 'json', '-f', 'sarif', '--output.sarif', 'out.sarif'];
    const result = await execute([...argv, '--show-documentation-url']);
    const json = JSON.parse(result.out) as { code: string; documentationUrl?: string; pointer?: string }[];
    expect(json.map((r) => [r.code, r.documentationUrl, r.pointer])).toEqual([
      ['title-required', 'https://example.com/title', undefined],
      ['version-hint', undefined, undefined],
    ]);
    const sarif = JSON.parse(result.files[join(base, 'out.sarif')] ?? '') as {
      runs: { tool: { driver: { version: string } } }[];
    };
    expect(sarif.runs[0]?.tool.driver.version).toBe(VERSION);
    expect((await execute(['lint', 'bad.yaml', '-r', 'rules.yaml', '--color'])).status).toBe(2);
    expect((await execute(['lint', 'bad.yaml', '-r', 'rules.yaml'], { color: true })).out).toContain('\u001b[');
  });

  it('prints what it does with --verbose', async () => {
    const result = await execute(['lint', 'bad.yaml', '-r', 'rules.yaml', '-v']);
    expect(result.out).toMatch(/^Found 2 rules \(2 enabled\)\nLinting .*bad\.yaml\n/);
  });

  it('reads stdin, named by --stdin-filepath', async () => {
    const piped = await execute(['lint', '-r', 'rules.yaml', '-v'], { stdin: 'openapi: 3.0.3\ninfo: {}\n' });
    expect(piped.out).toContain('Linting <STDIN>\n');
    expect(piped.out).toContain('<STDIN>\n');
    const named = await execute(['lint', '-r', 'rules.yaml', '--stdin-filepath', 'named.yaml'], {
      stdin: 'info: {}\n',
    });
    expect(named.out).toContain('named.yaml\n');
  });

  it('discovers the ruleset of the working directory, else lints with the built-in ruleset and says so', async () => {
    expect((await execute(['lint', 'doc.yaml'], { cwd: join(base, 'discover') })).status).toBe(1);
    const none = await execute(['lint', 'good.yaml', '-f', 'json']);
    expect(none.err).toBe(
      'No --ruleset and no configuration file (aspec-lint.yaml, .spectral.*, redocly.yaml) found: linting with aspec:recommended\n',
    );
    expect(none.out).toContain('"code": "');
    const quiet = await execute(['lint', '-q', '-f', 'json'], { stdin: 'openapi: 3.0.3\ninfo: {}\n' });
    expect(quiet.err).toBe('');
    expect(quiet.out).toContain('"code": "info-contact"');
    expect((await execute(['lint', 'proto/**/*.proto', '-f', 'json'])).err).toBe('');
  });

  it('runs the native rules on the tree engine with --engine tree, with the same results', async () => {
    const model = await execute(['lint', 'bad.yaml', '-f', 'json']);
    const tree = await execute(['lint', 'bad.yaml', '-f', 'json', '--engine', 'tree']);
    expect(tree.out).toBe(model.out);
    expect(tree.status).toBe(model.status);
  });

  it('writes the formats as Spectral does with --spectral-compat', async () => {
    const junit = await execute(['lint', 'bad.yaml', '-r', 'rules.yaml', '-f', 'junit']);
    expect(junit.out).toContain('package="aspec"');
    const compat = await execute(['lint', 'bad.yaml', '-r', 'rules.yaml', '-f', 'junit', '--spectral-compat']);
    expect(compat.out).toContain('package="org.spectral"');
  });

  it('lints protobuf modules with their buf configuration, once per module', async () => {
    const result = await execute(['lint', 'proto/**/*.proto', 'good.yaml', '-r', 'rules.yaml', '-v']);
    expect(result.out.match(/Linting /g)).toHaveLength(2);
    const builtin = await execute(['lint', 'proto/**/*.proto', '-f', 'text']);
    expect(builtin.status).toBe(1);
    expect(builtin.out).toContain('protoapi-field-lower-snake-case');
    expect(await execute(['lint', 'good.yaml', '-r', 'spectral:oas', '-q', '-f', 'json'])).toMatchObject({
      status: 1,
      err: '',
    });
  });

  it('reports targets that cannot be linted', async () => {
    const unmatched = await execute(['lint', '*.nothing', '--fail-on-unmatched-globs', '-r', 'rules.yaml']);
    expect(unmatched).toMatchObject({ status: 3, err: 'Unmatched glob patterns: `*.nothing`' });
    const nothing = await execute(['lint', '*.nothing', '-r', 'rules.yaml']);
    expect(nothing).toMatchObject({
      status: 3,
      err: 'No files found to lint. Please check your file path and extension and try again',
    });
    const remote = await execute(['lint', 'https://example.com/a.yaml', '-r', 'rules.yaml']);
    expect(remote).toMatchObject({ status: 2, err: 'Remote documents are not read: https://example.com/a.yaml' });
  });

  it('reports ruleset and resolver problems with exit status 2, missing files with 3', async () => {
    const missing = await execute(['lint', 'good.yaml', '-r', 'missing.yaml']);
    expect(missing).toMatchObject({ status: 3, err: `Could not read ruleset at ${join(base, 'missing.yaml')}.` });
    const absolute = await execute(['lint', 'good.yaml', '-r', join(base, 'missing.yaml')]);
    expect(absolute.err).toBe(`Could not read ruleset at ${join(base, 'missing.yaml')}.`);
    const invalid = await execute(['lint', 'good.yaml', '-r', 'invalid.yaml']);
    expect(invalid.status).toBe(2);
    expect(invalid.err).toMatch(
      /^Error running aspec lint!\nUse --verbose flag to print the error stack\.\nError #1: /,
    );
    expect(invalid.err).toContain(`${join(base, 'invalid.yaml')}:3:12 — `);
    const resolver = await execute(['lint', 'good.yaml', '--resolver', 'resolver.js']);
    expect(resolver).toMatchObject({
      status: 2,
      err: '--resolver is not supported: aspec lint resolves references with its own bundler',
    });
    const absent = await execute(['lint', 'good.yaml', '--resolver', join(base, 'none.js')]);
    expect(absent).toMatchObject({ status: 3, err: `Cannot find module '${join(base, 'none.js')}'` });
  });

  it('leaves $refs unread with --ignore-references', async () => {
    const followed = await execute(['lint', 'ref.yaml', '-r', 'rules.yaml', '-f', 'json']);
    expect(JSON.parse(followed.out)).toMatchObject([{ code: 'invalid-ref' }]);
    const ignored = await execute(['lint', 'ref.yaml', '-r', 'rules.yaml', '-f', 'json', '--ignore-references']);
    expect(ignored.status).toBe(0);
    expect(ignored.out.startsWith('[]')).toBe(true);
  });

  it('reports a throwing rule as a rule-error result (D-07)', async () => {
    const result = await execute(['lint', 'good.yaml', '-r', 'throws.js', '-f', 'text']);
    expect(result.status).toBe(1);
    expect(result.out).toContain('error rule-error "Rule "boom": Function "function" threw an exception: x"');
  });

  it('writes an output file', async () => {
    const result = await execute(['lint', 'bad.yaml', '-r', 'rules.yaml', '-o', 'report.txt', '-f', 'text']);
    expect(result.out).toBe('');
    expect(Object.keys(result.files)).toEqual([join(base, 'report.txt')]);
  });
});

const entries = (directory: string): string[] => {
  try {
    return readdirSync(join(directory, VERSION, 'results'));
  } catch {
    return [];
  }
};

describe('run: result cache and workers', () => {
  const LINTED = ['bad.yaml', 'hint.yaml', 'ref.yaml', 'good.yaml'];

  it('gives byte-identical output from the cache in every format', async () => {
    const cache = join(base, 'format-cache');
    const env = { FAST_LINT_CACHE_DIR: cache };
    for (const format of FORMAT_NAMES) {
      const argv = ['lint', ...LINTED, '-r', 'rules.yaml', '-f', format];
      const fresh = await execute([...argv, '--no-cache'], { env });
      expect(entries(cache)).toEqual([]);
      const miss = await execute(argv, { env });
      expect(entries(cache)).toHaveLength(LINTED.length);
      const hit = await execute(argv, { env });
      expect([miss, hit]).toEqual([fresh, fresh]);
      rmSync(cache, { recursive: true, force: true });
    }
  });

  it('answers unchanged documents from the cache, in the cache directory the options name', async () => {
    const argv = ['lint', 'bad.yaml', '-r', 'rules.yaml', '-f', 'json'];
    await execute([...argv, '--cache-location', 'located']);
    const directory = join(base, 'located', VERSION, 'results');
    const [entry = ''] = readdirSync(directory);
    const text = readFileSync(join(directory, entry), 'utf8');
    const body = '{"results":[],"rules":[]}';
    const header = JSON.parse(text.slice(0, text.indexOf('\n'))) as Record<string, unknown>;
    const digest = createHash('sha256').update(body).digest('hex');
    writeFileSync(join(directory, entry), `${JSON.stringify({ ...header, body: digest })}\n${body}`);
    expect((await execute([...argv, '--cache-dir', 'located'])).out).toBe(
      "[]No results with a severity of 'error' found!\n",
    );
    expect((await execute([...argv, '--cache-dir', 'located', '--no-cache'])).out).toContain('title-required');
    expect((await execute(argv, { env: { FAST_LINT_CACHE: '0', FAST_LINT_CACHE_DIR: 'located' } })).status).toBe(1);
    expect(entries(join(base, 'located'))).toHaveLength(1);
  });

  it('gives the output of one thread with workers, verbose lines included', async () => {
    const argv = ['lint', ...LINTED, 'proto/**/*.proto', '-r', 'rules.yaml', '-v', '--no-cache'];
    const single = await execute([...argv, '--workers', '1']);
    expect(single.out.match(/^Linting /gm)).toHaveLength(LINTED.length + 1);
    expect(await execute([...argv, '--workers', '3'])).toEqual(single);
    expect(await execute([...argv, '-f', 'json', '--workers', '2'])).toEqual(await execute([...argv, '-f', 'json']));
  });
});

describe('output files on disk', () => {
  it('the process IO writes them', async () => {
    const { processIO } = await import('../../src/lint-command/io.ts');
    const io = processIO(process);
    await io.writeFile(join(base, 'written.txt'), 'x');
    expect(readFileSync(join(base, 'written.txt'), 'utf8')).toBe('x');
  });
});
