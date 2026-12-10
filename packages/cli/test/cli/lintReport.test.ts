import { describe, expect, it } from 'vite-plus/test';
import { createRuleRegistry, CORE_RULES } from '../../src/report/index.ts';
import { lintFinding, lintReport, lintRule, type LintResultShape } from '../../src/cli/lintReport.ts';

const result = (overrides: Partial<LintResultShape> = {}): LintResultShape => ({
  code: 'operation-summary',
  message: 'Operation must have a "summary".',
  path: ['paths', '/a~b', 'get'],
  severity: 1,
  source: '/repo/specs/api.yaml',
  range: { start: { line: 4, character: 2 }, end: { line: 4, character: 6 } },
  ...overrides,
});

const env = (cwd = '/repo') => ({
  cwd,
  arguments: ['lint'],
  clock: () => new Date(0),
  rules: createRuleRegistry(CORE_RULES),
  schemas: {},
  io: { cwd, stdout: () => undefined, stderr: () => undefined, writeFile: () => Promise.resolve() },
});

describe('lint results as findings', () => {
  it('locates a result at its file, pointer and 1-based range, its message as untrusted data', () => {
    expect(lintFinding(result(), '/repo')).toMatchObject({
      rule: 'lint/operation-summary',
      category: 'lint',
      level: 'W',
      message: { template: 'result', text: 'The lint rule operation-summary reports a problem.' },
      location: {
        file: 'specs/api.yaml',
        pointer: '/paths/~1a~0b/get',
        range: { startLine: 5, startColumn: 3, endLine: 5, endColumn: 7 },
      },
      actual: { message: 'Operation must have a "summary".', path: ['paths', '/a~b', 'get'] },
      remediation: { fixability: 'manual' },
    });
  });

  it('maps severities to levels and keeps relative or missing sources', () => {
    const levels = [0, 1, 2, 3, 9].map((severity) => lintFinding(result({ severity }), '/repo').level);
    expect(levels).toEqual(['E', 'W', 'I', 'I', 'I']);
    expect(lintFinding(result({ source: 'rel/a.yaml', code: 7 }), '/repo')).toMatchObject({
      rule: 'lint/7',
      location: { file: 'rel/a.yaml' },
    });
    expect(lintFinding(result({ source: undefined }), '/repo').location.file).toBeUndefined();
  });

  it('keeps the fingerprint across line moves', () => {
    const moved = result({ range: { start: { line: 40, character: 0 }, end: { line: 41, character: 0 } } });
    expect(lintFinding(moved, '/repo').id).toBe(lintFinding(result(), '/repo').id);
  });

  it('defines one external rule per result code', () => {
    expect(lintRule('no-$ref-siblings')).toMatchObject({ id: 'lint/no-$ref-siblings', family: 'lint', version: 1 });
  });
});

describe('the lint report', () => {
  it('takes the exit outcome from the linter status and describes the rules in SARIF', () => {
    const errors = lintReport(env(), { status: 1, results: [result({ severity: 0 })], written: false });
    expect(errors.report).toMatchObject({ status: 'failed', exit: { code: 1, condition: 'findings' } });
    expect(errors.written).toBe(false);
    const sarif = errors.formats?.sarif?.(errors.report) ?? '';
    expect(sarif).toContain('"id": "lint/operation-summary"');
    expect(errors.formats?.text?.(errors.report)).toContain('lint/operation-summary');
    const statuses = [0, 2, 3, 4, 7].map((status) => lintReport(env(), { status, results: [], written: true }));
    expect(statuses.map(({ report }) => report.exit.condition)).toEqual([
      'success',
      'config',
      'missing',
      'internal',
      'internal',
    ]);
  });

  it('adds a lint rule only once per code, and never over a registered one', () => {
    const registered = createRuleRegistry([...CORE_RULES, lintRule('operation-summary')]);
    const outcome = { status: 0, results: [result(), result({ code: 'other' })], written: true };
    const report = lintReport({ ...env(), rules: registered }, outcome);
    expect(report.report.counts.byRule).toEqual({ 'lint/operation-summary': 1, 'lint/other': 1 });
  });
});
