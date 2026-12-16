import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vite-plus/test';
import { runCli } from '../../support/runCli.ts';
import { tempDir } from '../../support/tempDir.ts';
import { REPORT_SCHEMA } from '../../../src/report/index.ts';
import { lintArguments, linterArgv, runLint, type LintModule } from '../../../src/cli/commands/lint.ts';

const API =
  'openapi: 3.1.0\ninfo:\n  title: t\n  version: "1"\npaths:\n  /a:\n    get:\n      responses:\n        "200":\n          description: ok\n';

async function api(): Promise<string> {
  const dir = await tempDir();
  await writeFile(join(dir.path, 'api.yaml'), API);
  return dir.path;
}

describe('aspec lint arguments', () => {
  it("takes the arguments after lint, without aspec's global options", () => {
    expect(lintArguments(['lint', 'a.yaml', '-f', 'json'])).toEqual(['a.yaml', '-f', 'json']);
    expect(lintArguments(['--report', 'json', 'lint', 'a.yaml', '--cwd', 'x', '-q'])).toEqual(['a.yaml', '-q']);
    expect(lintArguments(['--report=json', 'lint', '--cwd=x', 'explain', 'r'])).toEqual(['explain', 'r']);
    expect(lintArguments(['lint'])).toEqual([]);
  });

  it('passes subcommands as written and prefixes a lint of documents', () => {
    expect(linterArgv(['explain', 'r'])).toEqual(['explain', 'r']);
    expect(linterArgv(['config', 'print'])).toEqual(['config', 'print']);
    expect(linterArgv(['migrate'])).toEqual(['migrate']);
    expect(linterArgv(['convert', 'a.yaml'])).toEqual(['convert', 'a.yaml']);
    expect(linterArgv(['a.yaml', '-q'])).toEqual(['lint', 'a.yaml', '-q']);
    expect(linterArgv([])).toEqual(['lint']);
  });
});

describe('aspec lint', () => {
  it("writes the linter's output and exits with its status, without a report of its own", async () => {
    const cwd = await api();
    const result = await runCli(['lint', 'api.yaml', '-f', 'json', '-q', '--no-cache'], cwd);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('"code": "info-description"');
    expect(result.report).toMatchObject({ command: 'lint', exit: { code: 0, condition: 'success' }, findings: [] });
  });

  it('exits 1 at the fail severity, 2 for usage and 3 for a missing file', async () => {
    const cwd = await api();
    expect((await runCli(['lint', 'api.yaml', '-q', '-F', 'warn', '--no-cache'], cwd)).exitCode).toBe(1);
    expect((await runCli(['lint', 'api.yaml', '--nope'], cwd)).exitCode).toBe(2);
    const missing = await runCli(['lint', 'gone.yaml'], cwd);
    expect(missing).toMatchObject({ exitCode: 3, report: { exit: { condition: 'missing' } } });
    expect(missing.stderr).toContain('No files found to lint');
  });

  it("runs the linter's subcommands and its help", async () => {
    const cwd = await api();
    const explained = await runCli(['lint', 'explain', 'operation-summary'], cwd);
    expect(explained.exitCode).toBe(0);
    expect(explained.stdout).toContain('operation-summary');
    const help = await runCli(['lint', '--help'], cwd);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain('aspec lint [documents..]');
    const printed = await runCli(['--cwd', cwd, 'lint', 'config', 'print'], cwd);
    expect(printed.stdout).toContain('No configuration file');
  });

  it('reports the results as lint/ findings with --report, leaving out its own standard output', async () => {
    const cwd = await api();
    const result = await runCli(['lint', 'api.yaml', '--no-cache', '--report', 'json'], cwd);
    expect(result.exitCode).toBe(0);
    const report = result.report;
    expect(JSON.parse(result.stdout)).toEqual(JSON.parse(JSON.stringify(report)));
    expect(report?.findings.length).toBeGreaterThan(0);
    expect(report?.findings.every((finding) => finding.rule.startsWith('lint/'))).toBe(true);
    expect(report?.findings[0]?.location.file).toBe('api.yaml');
    const ajv = new Ajv2020({ strict: true });
    ajv.addKeyword('x-untrusted');
    expect(ajv.compile(REPORT_SCHEMA)(JSON.parse(JSON.stringify(report)))).toBe(true);
    const sarif = await runCli(['--report=sarif', 'lint', 'api.yaml', '-q', '--no-cache'], cwd);
    expect(sarif.stdout).toContain('"id": "lint/info-description"');
  });

  it('keeps its own output when the report goes to a file', async () => {
    const cwd = await api();
    const result = await runCli(['lint', 'api.yaml', '-f', 'json', '-q', '--report', 'md=r.md'], cwd);
    expect(result.stdout.startsWith('[')).toBe(true);
  });

  it('loads the linter only when the command runs', async () => {
    const cwd = await api();
    let loaded = 0;
    const load = (): Promise<LintModule> => {
      loaded += 1;
      return import('../../../src/lint-command/index.ts');
    };
    const env = {
      cwd,
      arguments: ['lint', 'missing.yaml'],
      clock: () => new Date(0),
      rules: (await import('../../../src/cli/catalog.ts')).cliRegistry(),
      schemas: {},
      io: { cwd, stdout: () => undefined, stderr: () => undefined, writeFile: () => Promise.resolve() },
    };
    const result = await runLint(env, load);
    expect(loaded).toBe(1);
    expect(result.report.exit).toEqual({ code: 3, condition: 'missing' });
    expect(result.written).toBe(true);
  });
});
