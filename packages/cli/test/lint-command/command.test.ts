import { describe, expect, it } from 'vite-plus/test';
import { commandOf, type Command, type LintSettings } from '../../src/lint-command/command.ts';
import { lintHelp, mainHelp } from '../../src/lint-command/usage.ts';

const settings = (argv: string[], stdinIsTTY = true): LintSettings => {
  const command = commandOf(argv, stdinIsTTY);
  if (command.kind !== 'lint') throw new Error(`not a lint: ${JSON.stringify(command)}`);
  return command.settings;
};

const usage = (argv: string[], stdinIsTTY = true): string => {
  const command: Command = commandOf(argv, stdinIsTTY);
  if (command.kind !== 'usage') throw new Error(`not a usage error: ${command.kind}`);
  return command.message;
};

describe('commandOf', () => {
  it('help and version', () => {
    expect(commandOf(['--help'], true)).toEqual({ kind: 'help', text: mainHelp() });
    expect(commandOf(['lint', '--help'], true)).toEqual({ kind: 'help', text: lintHelp() });
    expect(commandOf(['lint', '--version'], true)).toEqual({ kind: 'version' });
  });

  it('commands', () => {
    expect(usage([])).toBe('');
    expect(usage(['unknown'])).toBe('Unknown command: unknown');
  });

  it('defaults of lint', () => {
    expect(settings(['lint', 'a.yaml'])).toEqual({
      documents: ['a.yaml'],
      stdin: false,
      encoding: 'utf8',
      outputs: [['stylish', '<stdout>']],
      compat: 'auto',
      spectralCompat: false,
      stdinFilepath: undefined,
      resolver: undefined,
      ignoreReferences: false,
      ruleset: undefined,
      failSeverity: 'error',
      displayOnlyFailures: false,
      ignoreUnknownFormat: false,
      failOnUnmatchedGlobs: false,
      showDocumentationUrl: false,
      verbose: false,
      quiet: false,
      cache: true,
      cacheDir: undefined,
      engine: 'auto',
      workers: 'auto',
      defaultFormat: true,
      maxProblems: 100,
      generateIgnoreFile: false,
      reportUnusedSuppressions: false,
    });
  });

  it('every option of lint', () => {
    const argv = ['lint', 'a.yaml', 'b.yaml', '-e', 'latin1', '-f', 'json', '-o', 'out.json', '--stdin-filepath', 's'];
    argv.push('--resolver', 'r.js', '-r', 'rules.yaml', '-F', 'warn', '-D', '--ignore-unknown-format');
    argv.push('--fail-on-unmatched-globs', '--show-documentation-url', '-v', '-q', '--ignore-references');
    argv.push('--no-cache', '--cache-dir', 'c', '--workers', '3', '--spectral-compat', '--engine', 'tree');
    argv.push('--generate-ignore-file', '--report-unused-suppressions', '--max-problems', '7');
    expect(settings(argv)).toEqual({
      documents: ['a.yaml', 'b.yaml'],
      stdin: false,
      encoding: 'latin1',
      outputs: [['json', 'out.json']],
      compat: 'spectral',
      spectralCompat: true,
      stdinFilepath: 's',
      resolver: 'r.js',
      ignoreReferences: true,
      ruleset: 'rules.yaml',
      failSeverity: 'warn',
      displayOnlyFailures: true,
      ignoreUnknownFormat: true,
      failOnUnmatchedGlobs: true,
      showDocumentationUrl: true,
      verbose: true,
      quiet: true,
      cache: false,
      cacheDir: 'c',
      engine: 'tree',
      workers: 3,
      defaultFormat: false,
      maxProblems: 7,
      generateIgnoreFile: true,
      reportUnusedSuppressions: true,
    });
  });

  it('cache and workers options', () => {
    expect(settings(['lint', 'a', '--cache-location', 'd', '--workers=auto'])).toMatchObject({
      cache: true,
      cacheDir: 'd',
      workers: 'auto',
    });
    expect(settings(['lint', 'a', '--cache-dir', 'c', '--cache-location', 'd']).cacheDir).toBe('c');
    expect(usage(['lint', 'a', '--workers', '0'])).toBe(
      'Invalid values:\n  Argument: workers, Given: "0", Choices: "auto", 1, 2, …',
    );
    expect(usage(['lint', 'a', '--workers', 'x', '-f', 'xml'])).toMatch(
      /format, Given: "xml".*\n.*workers, Given: "x"/s,
    );
  });

  it('--compat, and --spectral-compat as --compat spectral (D-54)', () => {
    expect(settings(['lint', 'a', '--compat', 'redocly'])).toMatchObject({ compat: 'redocly', spectralCompat: false });
    expect(settings(['lint', 'a', '--compat=spectral'])).toMatchObject({ compat: 'spectral', spectralCompat: true });
    expect(settings(['lint', 'a', '--spectral-compat', '--compat', 'spectral']).compat).toBe('spectral');
    expect(usage(['lint', 'a', '--compat', 'eslint'])).toMatch(
      /^Invalid values:\n {2}Argument: compat, Given: "eslint"/,
    );
    expect(usage(['lint', 'a', '--spectral-compat', '--compat', 'vacuum'])).toBe(
      'Invalid values:\n  Arguments spectral-compat and compat=vacuum are mutually exclusive (--spectral-compat is --compat spectral)',
    );
  });

  it('stdin without documents unless it is a terminal', () => {
    expect(settings(['lint'], false).stdin).toBe(true);
    expect(usage(['lint'])).toBe('No documents provided.');
  });

  it('unknown options and invalid choices', () => {
    expect(usage(['lint', 'a', '-rip'])).toBe('Unknown arguments: i, p');
    expect(usage(['lint', 'a', '--nope'])).toBe('Unknown argument: nope');
    expect(usage(['lint', 'a', '-f', 'xml'])).toMatch(/^Invalid values:\n {2}Argument: format, Given: "xml"/);
  });

  it('formats and outputs as Spectral pairs them', () => {
    expect(settings(['lint', 'a', '-f', 'json', '-f', 'junit', '--output.json', 'a.json']).outputs).toEqual([
      ['json', 'a.json'],
      ['junit', '<stdout>'],
    ]);
    expect(settings(['lint', 'a', '-f', 'json', '--output.json', 'a.json', '--output.nope', 'x']).outputs).toEqual([
      ['json', 'a.json'],
    ]);
    expect(settings(['lint', 'a', '--output.nope', 'x']).outputs).toEqual([['stylish', '<stdout>']]);
    expect(usage(['lint', 'a', '--output.json', 'a.json', '--output.html', 'b.html'])).toBe(
      'Output must be either string or unspecified when a single format is specified',
    );
    expect(usage(['lint', 'a', '-f', 'json', '-f', 'json', '--output.json', 'a.json'])).toBe(
      'The number of outputs must match the number of formats',
    );
    expect(usage(['lint', 'a', '-f', 'json', '-f', 'html'])).toBe(
      'The number of outputs must match the number of formats',
    );
    expect(usage(['lint', 'a', '-f', 'html', '-f', 'json', '--output.json', 'a', '--output.junit', 'b'])).toBe(
      'Missing outputs for the following formats: html',
    );
  });
});
