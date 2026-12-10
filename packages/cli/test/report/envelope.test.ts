import { describe, expect, it } from 'vite-plus/test';
import { FIXTURE_RULES, fixtureFinding, fixtureReport } from '../support/reports.ts';
import { ASPEC_VERSION, buildReport, countFindings, globMatch, sortFindings } from '../../src/report/index.ts';

describe('sortFindings', () => {
  it('orders by file, pointer, rule, fingerprint', () => {
    const a = fixtureFinding({ file: 'b.yaml', pointer: '/a' });
    const b = fixtureFinding({ file: 'a.yaml', pointer: '/z' });
    const c = fixtureFinding({ file: 'a.yaml', pointer: '/a' });
    const d = fixtureFinding({ file: 'a.yaml', pointer: '/a', level: 'W' });
    const e = fixtureFinding({ file: 'a.yaml', pointer: '/a', n: 2 });
    const sorted = sortFindings([a, b, d, c, e]);
    expect(sorted.map((f) => [f.location.file, f.location.pointer, f.rule])).toEqual([
      ['a.yaml', '/a', 'TS-001'],
      ['a.yaml', '/a', 'TS-001'],
      ['a.yaml', '/a', 'TS-003'],
      ['a.yaml', '/z', 'TS-001'],
      ['b.yaml', '/a', 'TS-001'],
    ]);
    expect(sortFindings([fixtureFinding(), fixtureFinding({ file: 'x' })])[0]?.location.file).toBeUndefined();
  });
});

describe('countFindings', () => {
  it('counts per level and per rule in code-point order', () => {
    const counts = countFindings([fixtureFinding({ level: 'W' }), fixtureFinding(), fixtureFinding()]);
    expect(counts).toEqual({ total: 3, byLevel: { E: 2, N: 0, W: 1, I: 0 }, byRule: { 'TS-001': 2, 'TS-003': 1 } });
    expect(Object.keys(counts.byRule)).toEqual(['TS-001', 'TS-003']);
  });
});

describe('globMatch', () => {
  it('matches segments, double stars and single characters', () => {
    expect(globMatch('api/*.yaml', 'api/a.yaml')).toBe(true);
    expect(globMatch('api/*.yaml', 'api/x/a.yaml')).toBe(false);
    expect(globMatch('api/**/a.yaml', 'api/a.yaml')).toBe(true);
    expect(globMatch('api/**/a.yaml', 'api/x/y/a.yaml')).toBe(true);
    expect(globMatch('api/**', 'api/x/y')).toBe(true);
    expect(globMatch('a?.yaml', 'ab.yaml')).toBe(true);
    expect(globMatch('a.yaml', 'aXyaml')).toBe(false);
    expect(globMatch('(a)+.yaml', '(a)+.yaml')).toBe(true);
  });
});

describe('buildReport', () => {
  it('builds a passing envelope without optional members', () => {
    const report = buildReport({ command: 'rules', rules: FIXTURE_RULES });
    expect(report).toEqual({
      schemaVersion: '1',
      command: 'rules',
      arguments: [],
      aspecVersion: ASPEC_VERSION,
      status: 'passed',
      exit: { code: 0, condition: 'success' },
      counts: { total: 0, byLevel: { E: 0, N: 0, W: 0, I: 0 }, byRule: {} },
      summary: { rootCauses: [] },
      coverage: [],
      findings: [],
    });
  });

  it('carries optional members and sorts coverage', () => {
    const report = fixtureReport();
    expect(report.status).toBe('failed');
    expect(report.coverage.map((c) => c.stage)).toEqual(['graph', 'lint', 'parse']);
    expect(report.plan).toHaveLength(1);
    expect(report.data).toEqual({ any: ['thing'] });
    expect(report.referenceDate?.source).toBe('option');
    expect(report.manifestDigest).toHaveLength(64);
  });

  it('derives status from the exit condition', () => {
    const base = { command: 'x', rules: FIXTURE_RULES };
    expect(buildReport({ ...base, conditions: ['incomplete'] }).status).toBe('incomplete');
    expect(buildReport({ ...base, conditions: ['cancelled'] }).status).toBe('cancelled');
    expect(buildReport({ ...base, findings: [fixtureFinding({ level: 'W' })], strict: true }).exit.code).toBe(1);
    expect(buildReport({ ...base, findings: [fixtureFinding()], informational: true, coverage: [] }).exit.code).toBe(0);
  });

  it('filters and truncates without changing pass or fail', () => {
    const root = fixtureFinding({ file: 'api/a.yaml', n: 1 });
    const blocked = fixtureFinding({ file: 'api/b.yaml', n: 2, blockedBy: [root.id] });
    const other = fixtureFinding({ file: 'schemas/c.yaml', level: 'W' });
    const findings = [blocked, other, root];
    const base = { command: 'check', rules: FIXTURE_RULES, findings };

    const byFile = buildReport({ ...base, filter: { files: ['api/**'] } });
    expect(byFile.findings.map((f) => f.location.file)).toEqual(['api/a.yaml', 'api/b.yaml']);
    expect(byFile.summary).toEqual({ rootCauses: [root.id], truncated: { shown: 2, total: 3 } });
    expect(byFile.exit.code).toBe(1);

    const byLevel = buildReport({ ...base, filter: { levels: ['W'] } });
    expect(byLevel.findings).toEqual([other]);
    expect(byLevel.exit.code).toBe(1);
    expect(byLevel.counts.total).toBe(3);

    const truncated = buildReport({ ...base, filter: { maxFindings: 1 } });
    expect(truncated.findings).toEqual([root]);
    expect(truncated.summary.truncated).toEqual({ shown: 1, total: 3 });

    const related = buildReport({ ...base, filter: { files: ['nothing/**'] } });
    expect(related.findings).toEqual([]);
    expect(buildReport({ ...base, filter: { levels: [], files: [] } }).summary.truncated).toBeUndefined();
  });

  it('filters by endpoint (operationId or route) without changing pass or fail', () => {
    const inEndpoint = { ...fixtureFinding({ file: 'api/a.yaml' }), context: { endpoint: 'getA', route: 'GET /a' } };
    const elsewhere = fixtureFinding({ file: 'schemas/b.yaml', n: 2 });
    const base = { command: 'check', rules: FIXTURE_RULES, findings: [inEndpoint, elsewhere] };
    expect(buildReport({ ...base, filter: { endpoints: ['getA'] } }).findings).toEqual([inEndpoint]);
    expect(buildReport({ ...base, filter: { endpoints: ['GET /a'] } }).findings).toEqual([inEndpoint]);
    const none = buildReport({ ...base, filter: { endpoints: ['other'] } });
    expect(none.findings).toEqual([]);
    expect(none.exit.code).toBe(1);
  });

  it('matches related locations in the file filter', () => {
    const report = fixtureReport({ filter: { files: ['schemas/A.yaml'] } });
    expect(report.findings).toHaveLength(1);
  });
});
