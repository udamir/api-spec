import { describe, expect, it } from 'vite-plus/test';
import { invalidChoices, parseArgs } from '../../src/lint-command/args.ts';
import { GLOBAL_OPTIONS, isEncoding, isFailSeverity, LINT_OPTIONS } from '../../src/lint-command/options.ts';

const SPECS = [...GLOBAL_OPTIONS, ...LINT_OPTIONS];
const parse = (argv: string[]) => parseArgs(argv, SPECS);
const values = (argv: string[]) => Object.fromEntries(parse(argv).values);

describe('parseArgs', () => {
  it('reads long options with separate and inline values', () => {
    expect(values(['--ruleset', 'r.yaml', '--encoding=ascii', '--stdin-filepath='])).toEqual({
      ruleset: 'r.yaml',
      encoding: 'ascii',
      'stdin-filepath': '',
    });
  });

  it('collects repeated array options, and `---name` reads as `--name`', () => {
    expect(values(['--format', 'json', '-f', 'junit', '---format', 'html'])).toEqual({
      format: ['json', 'junit', 'html'],
    });
  });

  it('a string option without a value is empty; a dash alone is a value', () => {
    expect(values(['--ruleset', '--quiet'])).toEqual({ ruleset: '', quiet: true });
    expect(values(['--ruleset'])).toEqual({ ruleset: '' });
    expect(values(['--ruleset', '-'])).toEqual({ ruleset: '-' });
  });

  it('reads booleans, their negation and explicit values', () => {
    expect(
      values(['--quiet', '--no-cache', '--verbose=false', '-D', 'true', '--ignore-unknown-format', 'false']),
    ).toEqual({
      quiet: true,
      cache: false,
      verbose: false,
      'display-only-failures': true,
      'ignore-unknown-format': false,
    });
  });

  it('accepts camel-case names', () => {
    expect(values(['--ignoreUnknownFormat', '--failSeverity', 'warn'])).toEqual({
      'ignore-unknown-format': true,
      'fail-severity': 'warn',
    });
  });

  it('reads dotted outputs', () => {
    const args = parse(['--output.json', 'a.json', '--output.githubActions=b.txt', '--output.html']);
    expect(args.outputs).toEqual({ json: 'a.json', 'github-actions': 'b.txt', html: '' });
  });

  it('reads clusters of short options', () => {
    expect(values(['-Dq'])).toEqual({ 'display-only-failures': true, quiet: true });
    expect(values(['-qr', 'x.yaml'])).toEqual({ quiet: true, ruleset: 'x.yaml' });
    expect(values(['-r=x.yaml'])).toEqual({ ruleset: 'x.yaml' });
    expect(values(['-o./out.json'])).toEqual({ output: './out.json' });
    expect(values(['-q=false'])).toEqual({ quiet: false });
  });

  it('reports unknown options as written', () => {
    expect(parse(['-rip']).unknown).toEqual(['i', 'p']);
    expect(parse(['--foo', '--no-bar', '--no-ruleset', '--quiet=1', '--x=1']).unknown).toEqual([
      'foo',
      'no-bar',
      'no-ruleset',
      'x',
    ]);
  });

  it('keeps positionals, negative numbers and everything after --', () => {
    expect(parse(['lint', 'a.yaml', '-1', '-', '--', '--quiet', 'b']).positionals).toEqual([
      'lint',
      'a.yaml',
      '-1',
      '-',
      '--quiet',
      'b',
    ]);
  });
});

describe('invalidChoices', () => {
  it('lists values outside the choices as yargs does', () => {
    const args = parse(['--format', 'json', '--format', 'xml', '--fail-severity', 'fatal', '--ruleset', 'x']);
    expect(invalidChoices(args, SPECS)).toEqual([
      'Argument: format, Given: "xml", Choices: "json", "stylish", "junit", "html", "text", "teamcity", "pretty", "github-actions", "sarif", "code-climate", "gitlab", "markdown", "codeframe", "checkstyle", "codeclimate", "summary"',
      'Argument: fail-severity, Given: "fatal", Choices: "error", "warn", "info", "hint"',
    ]);
    expect(invalidChoices(parse(['--quiet']), SPECS)).toEqual([]);
  });
});

describe('option guards', () => {
  it('checks encodings and fail severities', () => {
    expect(isEncoding('latin1')).toBe(true);
    expect(isEncoding('hex')).toBe(false);
    expect(isFailSeverity('hint')).toBe(true);
    expect(isFailSeverity('fatal')).toBe(false);
  });
});
