import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vite-plus/test';
import { FIXTURE_RULES, fixtureReport } from '../support/reports.ts';
import { AspecError } from '../../src/util/index.ts';
import { buildReport, createFinding, findingFromError, REPORT_SCHEMA } from '../../src/report/index.ts';

function validator(): (data: unknown) => boolean {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  ajv.addKeyword('x-untrusted');
  return ajv.compile(REPORT_SCHEMA);
}

function roundTrip(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

describe('REPORT_SCHEMA', () => {
  const validate = validator();

  it('accepts reports built by buildReport', () => {
    expect(validate(roundTrip(fixtureReport()))).toBe(true);
    expect(validate(roundTrip(buildReport({ command: 'rules', rules: FIXTURE_RULES })))).toBe(true);
    const full = createFinding(FIXTURE_RULES.require('TS-001'), {
      template: 't',
      change: { migration: 'LB-1', group: 0, list: 'add', index: 0 },
      patch: { file: 'migrations/LB-1.yaml', sha256: 'e'.repeat(64), changes: [{ file: 'a.yaml' }] },
      choices: [{ label: 'keep', command: 'aspec resolve' }],
      context: { endpoint: 'getX', direction: 'response', status: '200' },
      blocks: ['x'],
    });
    const error = findingFromError(
      FIXTURE_RULES,
      new AspecError('missing', { rule: 'RT-002', template: 'git-missing' }),
    );
    expect(validate(roundTrip(buildReport({ command: 'x', rules: FIXTURE_RULES, findings: [full, error] })))).toBe(
      true,
    );
  });

  it('rejects reports with unknown members or bad values', () => {
    expect(validate({ ...fixtureReport(), extra: 1 })).toBe(false);
    expect(validate({})).toBe(false);
  });

  it('marks API content as untrusted', () => {
    const text = JSON.stringify(REPORT_SCHEMA);
    expect(text.match(/"x-untrusted":true/g)?.length).toBeGreaterThan(10);
  });
});
