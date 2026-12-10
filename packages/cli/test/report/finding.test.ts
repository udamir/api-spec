import { describe, expect, it } from 'vite-plus/test';
import { AspecError } from '../../src/util/index.ts';
import {
  CORE_REGISTRY,
  createFinding,
  findingFromError,
  fingerprint,
  formatTemplate,
  internalFinding,
} from '../../src/report/index.ts';

describe('formatTemplate', () => {
  it('replaces known placeholders and keeps unknown ones', () => {
    expect(formatTemplate('a {n} b {w}', { n: 3, w: 'x' })).toBe('a 3 b x');
    expect(formatTemplate('a {missing}', {})).toBe('a {missing}');
    expect(formatTemplate('a {toString}')).toBe('a {toString}');
  });
});

describe('fingerprint', () => {
  it('ignores ranges and depends on rule, file, pointer, endpoint and template', () => {
    const base = fingerprint('IN-002', { file: 'a.yaml', pointer: '/x' }, undefined, 't');
    const moved = fingerprint(
      'IN-002',
      { file: 'a.yaml', pointer: '/x', range: { startLine: 9, startColumn: 1, endLine: 9, endColumn: 2 } },
      undefined,
      't',
    );
    expect(moved).toBe(base);
    expect(base).toHaveLength(16);
    expect(fingerprint('IN-002', { file: 'a.yaml', pointer: '/x' }, { endpoint: 'op' }, 't')).not.toBe(base);
    expect(fingerprint('IN-002', {}, undefined, 't')).not.toBe(base);
  });

  it('keeps two engine problems one rule maps at one node apart (the engine code)', () => {
    const rule = CORE_REGISTRY.require('OA-002');
    const at = { template: 'engine', file: 'api/x.yaml', pointer: '/responses' };
    const two = createFinding(rule, { ...at, vars: { code: 'operation-operationId' } });
    const four = createFinding(rule, { ...at, vars: { code: 'operation-operationId-unique' } });
    expect(two.id).not.toBe(four.id);
    const plain = createFinding(CORE_REGISTRY.require('IN-004'), { template: 'conflict-markers', vars: { count: 2 } });
    expect(plain.id).toBe(fingerprint('IN-004', {}, undefined, 'conflict-markers'));
  });
});

describe('createFinding', () => {
  const rule = CORE_REGISTRY.require('IN-004');

  it('fills the minimal finding', () => {
    const finding = createFinding(rule, { template: 'conflict-markers', vars: { count: 2 } });
    expect(finding).toEqual({
      id: finding.id,
      rule: 'IN-004',
      ruleVersion: 1,
      level: 'E',
      category: 'IN',
      message: { template: 'conflict-markers', text: 'The file contains 2 unresolved merge-conflict marker line(s).' },
      location: {},
      remediation: { fixability: 'manual', action: rule.action },
    });
  });

  it('carries every optional field', () => {
    const range = { startLine: 1, startColumn: 1, endLine: 1, endColumn: 8 };
    const patch = { file: 'm.yaml', sha256: '0'.repeat(64), changes: [] };
    const finding = createFinding(rule, {
      template: 'conflict-markers',
      file: 'a.yaml',
      pointer: '',
      range,
      change: { migration: 'LB-1', group: 0, list: 'add', index: 2 },
      related: [{ file: 'b.yaml', role: 'other' }],
      context: { endpoint: 'getX' },
      actual: { a: 1 },
      expected: null,
      level: 'W',
      action: 'Custom.',
      command: 'aspec x',
      patch,
      choices: [{ label: 'one' }],
      blocks: ['f1'],
      blockedBy: ['f2'],
    });
    expect(finding.level).toBe('W');
    expect(finding.location).toEqual({
      file: 'a.yaml',
      pointer: '',
      range,
      change: { migration: 'LB-1', group: 0, list: 'add', index: 2 },
    });
    expect(finding.expected).toBeNull();
    expect(finding.remediation).toEqual({
      fixability: 'manual',
      action: 'Custom.',
      command: 'aspec x',
      patch,
      choices: [{ label: 'one' }],
    });
    expect(finding.blocks).toEqual(['f1']);
    expect(finding.blockedBy).toEqual(['f2']);
    expect(finding.related).toHaveLength(1);
    expect(finding.context).toEqual({ endpoint: 'getX' });
  });

  it('refuses an unknown template', () => {
    expect(() => createFinding(rule, { template: 'nope' })).toThrow('has no template');
  });
});

describe('findingFromError', () => {
  it('converts a seed with every field', () => {
    const error = new AspecError('missing', {
      rule: 'RT-002',
      template: 'object-missing',
      vars: {},
      file: 'f',
      pointer: '/p',
      actual: 'abc',
      expected: 'def',
      command: 'git fetch',
    });
    const finding = findingFromError(CORE_REGISTRY, error);
    expect(finding.rule).toBe('RT-002');
    expect(finding.location).toEqual({ file: 'f', pointer: '/p' });
    expect(finding.actual).toBe('abc');
    expect(finding.expected).toBe('def');
    expect(finding.remediation.command).toBe('git fetch');
  });

  it('falls back to an internal finding for an unknown rule or template', () => {
    expect(findingFromError(CORE_REGISTRY, new AspecError('config', { rule: 'ZZ-001', template: 'x' })).rule).toBe(
      'RT-001',
    );
    expect(findingFromError(CORE_REGISTRY, new AspecError('config', { rule: 'IN-006', template: 'x' })).rule).toBe(
      'RT-001',
    );
    expect(internalFinding().message.template).toBe('exception');
  });
});
