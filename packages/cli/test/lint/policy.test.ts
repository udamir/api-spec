import { describe, expect, it } from 'vite-plus/test';
import { CHECK_RULES } from '../support/lint.ts';
import { buildTree, ordersFiles } from '../support/tree.ts';
import { manifestOf } from '../../src/layout/index.ts';
import { treeFinding } from '../../src/lint/finding.ts';
import type { JsonObject } from '../../src/util/index.ts';
import { applyPolicy } from '../../src/lint/policy.ts';

const tree = await buildTree(ordersFiles('shared'));
const warning = treeFinding(tree, 'IS-011', {
  template: 'ignored',
  file: 'api/orders/getOrder.yaml',
  pointer: '/parameters/0/name',
});
const other = treeFinding(tree, 'IS-011', {
  template: 'ignored',
  file: 'api/orders/listOrders.yaml',
  pointer: '/parameters/0/name',
});
const fixed = treeFinding(tree, 'RF-002', {
  template: 'missing-file',
  file: 'api/orders/getOrder.yaml',
  pointer: '/x',
});

function policy(lint: JsonObject, referenceDate = '2026-06-01T10:00:00.000Z') {
  const manifest = manifestOf({ format: 1, name: 'orders', lint });
  return applyPolicy([warning, other, fixed], { manifest, referenceDate, rules: CHECK_RULES });
}

describe('lint policy', () => {
  it('keeps findings without a policy', () => {
    expect(policy({})).toEqual({ findings: [warning, other, fixed], problems: [], suppressed: 0 });
  });

  it('overrides the level of configurable rules and drops them with off', () => {
    expect(policy({ severities: { 'IS-011': 'E' } }).findings.map((f) => f.level)).toEqual(['E', 'E', 'E']);
    const off = policy({ severities: { 'IS-011': 'off' } });
    expect(off.findings).toEqual([fixed]);
    expect(off.suppressed).toBe(2);
  });

  it('refuses overrides and exceptions of rules that do not allow them (IN-006)', () => {
    const result = policy({
      severities: { 'RF-002': 'off', 'XX-999': 'W' },
      exceptions: [{ rule: 'RF-002', reason: 'no', expires: '2030-01-01' }],
    });
    expect(result.findings).toEqual([warning, other, fixed]);
    expect(result.problems.map((p) => [p.rule, p.location.pointer, p.actual])).toEqual([
      ['IN-006', '/lint/severities/RF-002', 'RF-002'],
      ['IN-006', '/lint/severities/XX-999', 'XX-999'],
      ['IN-006', '/lint/exceptions/0/rule', 'RF-002'],
    ]);
  });

  it('waives findings with an exception until it expires at the reference date', () => {
    const exception = {
      rule: 'IS-011',
      file: 'api/orders/getOrder.yaml',
      pointer: '/parameters/0/name',
      reason: 'legacy',
      expires: '2026-06-01',
    };
    expect(policy({ exceptions: [exception] }).findings).toEqual([other, fixed]);
    expect(policy({ exceptions: [exception] }, '2026-06-02T00:00:00.000Z').findings).toEqual([warning, other, fixed]);
    const wide = { rule: 'IS-011', reason: 'legacy', expires: '2027-01-01' };
    expect(policy({ exceptions: [wide] }).findings).toEqual([fixed]);
    const elsewhere = { ...exception, pointer: '/other' };
    expect(policy({ exceptions: [elsewhere] }).findings).toHaveLength(3);
  });
});
