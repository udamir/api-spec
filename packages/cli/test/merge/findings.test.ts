import { describe, expect, it } from 'vite-plus/test';
import { createRuleRegistry } from '../../src/report/index.ts';
import type { DriverOutcome } from '../../src/merge/driver.ts';
import { displayPath, driverFindings } from '../../src/merge/findings.ts';
import { MERGE_RULES } from '../../src/merge/rules.ts';
import type { RenderedConflict } from '../../src/merge/types.ts';

const lines = { start: 3, end: 9 };

function conflict(patch: Partial<RenderedConflict>): RenderedConflict {
  return {
    rule: 'MG-001',
    path: '/{version}/a',
    anchor: '/{version}/a',
    values: { base: 1 },
    derived: false,
    lines,
    ...patch,
  };
}

function outcome(patch: Partial<DriverOutcome>): DriverOutcome {
  return {
    exitCode: 1,
    path: 'schemas/A.yaml',
    clean: false,
    conflicts: [],
    events: [],
    operation: { kind: 'none' },
    version: 'v1.2',
    ...patch,
  };
}

describe('driverFindings', () => {
  it('reports each conflict at its marker region with the version key in the pointer', () => {
    const [finding] = driverFindings(outcome({ conflicts: [conflict({})] }));
    expect(finding).toMatchObject({
      rule: 'MG-001',
      level: 'E',
      message: { template: 'value' },
      location: {
        file: 'schemas/A.yaml',
        pointer: '/v1.2/a',
        range: { startLine: 3, startColumn: 1, endLine: 9, endColumn: 1 },
      },
      actual: { base: 1 },
    });
  });

  it('chooses the template by rule; derived conflicts point to aspec rebase; comment overlaps say so', () => {
    const conflicts: RenderedConflict[] = [
      conflict({ rule: 'MG-002', path: '/b' }),
      conflict({ rule: 'MG-003', path: '/c' }),
      conflict({ rule: 'MG-006', path: '/d' }),
      conflict({ rule: 'MG-007', path: '/e' }),
      conflict({ rule: 'MG-007', path: '/f#comment-before', detail: 'comment-before' }),
      conflict({
        rule: 'MG-013',
        path: '/g',
        nodes: ['/g/required/[=x]', '/g/properties/x'],
        detail: 'required-properties',
      }),
      conflict({ rule: 'MG-001', path: '/migrations', derived: true }),
    ];
    const findings = driverFindings(outcome({ conflicts }));
    expect(findings.map((finding) => finding.message.template)).toEqual([
      'removed-changed',
      'added',
      'reorder',
      'text',
      'comment',
      'linked',
      'derived',
    ]);
    expect(findings[5]?.actual).toEqual({ base: 1, nodes: ['/g/required/[=x]', '/g/properties/x'] });
    expect(findings[6]?.remediation).toMatchObject({ command: 'aspec rebase' });
  });

  it('reports the fallback and the automatic decisions', () => {
    const findings = driverFindings(
      outcome({
        fallback: 'parse',
        events: [
          { path: '/{version}', detail: 'paired', side: 'incoming' },
          { path: '/x', detail: 'text-diff3' },
        ],
      }),
    );
    expect(
      findings.map((finding) => [
        finding.rule,
        finding.level,
        finding.message.template,
        finding.location.pointer,
        finding.actual,
      ]),
    ).toEqual([
      ['MG-009', 'W', 'parse', undefined, undefined],
      ['MG-011', 'I', 'paired', '/v1.2', 'incoming'],
      ['MG-011', 'I', 'text-diff3', '/x', undefined],
    ]);
  });
});

describe('displayPath', () => {
  it('replaces the version slot only at the start, and only with a version', () => {
    expect(displayPath('/{version}/a', 'v2.0')).toBe('/v2.0/a');
    expect(displayPath('/{version}', 'v2.0')).toBe('/v2.0');
    expect(displayPath('/{version}/a', undefined)).toBe('/{version}/a');
    expect(displayPath('/migrations', 'v2.0')).toBe('/migrations');
  });
});

describe('MERGE_RULES', () => {
  it('defines MG-001..MG-011 and MG-013', () => {
    expect(
      createRuleRegistry(MERGE_RULES)
        .all()
        .map((rule) => `${rule.id} ${rule.level}`),
    ).toEqual([
      'MG-001 E',
      'MG-002 E',
      'MG-003 E',
      'MG-004 E',
      'MG-005 E',
      'MG-006 E',
      'MG-007 E',
      'MG-008 E',
      'MG-009 W',
      'MG-010 E',
      'MG-011 I',
      'MG-013 E',
    ]);
  });
});
