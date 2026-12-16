import { describe, expect, it } from 'vite-plus/test';
import type { LintSettings } from '../../src/lint-command/command.ts';
import type { CliIO } from '../../src/lint-command/io.ts';
import { report } from '../../src/lint-command/output.ts';

const settings: LintSettings = {
  documents: [],
  stdin: false,
  encoding: 'utf8',
  outputs: [['json', '<stdout>']],
  stdinFilepath: undefined,
  ignoreReferences: false,
  ruleset: undefined,
  failSeverity: 'error',
  displayOnlyFailures: false,
  ignoreUnknownFormat: false,
  failOnUnmatchedGlobs: false,
  showDocumentationUrl: true,
  verbose: false,
  quiet: false,
  cache: false,
  cacheDir: undefined,
  workers: 1,
  generateIgnoreFile: false,
  reportUnusedSuppressions: false,
  ignoreFiles: undefined,
};

describe('report', () => {
  it('formats results without a source', async () => {
    let out = '';
    const io: CliIO = {
      cwd: '/',
      stdinIsTTY: true,
      color: false,
      errorColor: false,
      env: {},
      stdout: (text) => {
        out += text;
        return Promise.resolve();
      },
      stderr: () => Promise.resolve(),
      readStdin: () => Promise.resolve(''),
      writeFile: () => Promise.resolve(),
    };
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
    const results = [{ code: 'a', message: 'm', path: [], severity: 1 as const, range }];
    const outcome = {
      results,
      groups: [{ target: '<STDIN>', results }],
      rules: [{ name: 'a', description: undefined, documentationUrl: undefined, severity: 1, enabled: true }],
      version: '1.0.0',
    };
    expect(await report(outcome, settings, io)).toBe(0);
    expect(JSON.parse(out)).toEqual([{ code: 'a', message: 'm', path: [], severity: 1, range }]);
    out = '';
    const documented = {
      ...outcome,
      rules: [
        { name: 'a', description: undefined, documentationUrl: 'https://example.com/a', severity: 1, enabled: true },
      ],
    };
    expect(await report(documented, { ...settings, outputs: [['sarif', '<stdout>']] }, io)).toBe(0);
    expect(out).toContain('"helpUri": "https://example.com/a"');
  });
});
