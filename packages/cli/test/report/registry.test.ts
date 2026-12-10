import { describe, expect, it } from 'vite-plus/test';
import {
  CORE_REGISTRY,
  CORE_RULES,
  createRuleRegistry,
  defineExternalRule,
  defineRule,
  isExternalRuleId,
} from '../../src/report/index.ts';

const spec = {
  id: 'XX-001',
  level: 'W',
  title: 'sample',
  description: 'A sample rule.',
  fixability: 'safe',
  action: 'Do it.',
  templates: { t: 'Template.' },
} as const;

describe('defineRule', () => {
  it('derives family and version', () => {
    const rule = defineRule(spec);
    expect(rule.family).toBe('XX');
    expect(rule.version).toBe(1);
    expect(defineRule({ ...spec, version: 3 }).version).toBe(3);
  });

  it('rejects malformed ids and empty template tables', () => {
    expect(() => defineRule({ ...spec, id: 'X-1' })).toThrow('invalid rule id');
    expect(() => defineRule({ ...spec, templates: {} })).toThrow('no message templates');
  });
});

describe('defineExternalRule', () => {
  const external = {
    namespace: 'lint',
    code: 'no-$ref-siblings',
    level: 'W',
    title: 't',
    description: 'd',
    action: 'a',
    templates: { r: 'R.' },
  } as const;

  it('names a tool rule <namespace>/<code> in the namespace family', () => {
    const rule = defineExternalRule(external);
    expect(rule).toMatchObject({ id: 'lint/no-$ref-siblings', family: 'lint', version: 1, fixability: 'manual' });
    expect(
      createRuleRegistry([rule])
        .select('lint')
        .map((r) => r.id),
    ).toEqual(['lint/no-$ref-siblings']);
  });

  it('rejects malformed ids and empty template tables', () => {
    expect(() => defineExternalRule({ ...external, namespace: 'Lint' })).toThrow('invalid external rule id');
    expect(() => defineExternalRule({ ...external, code: 'a\nb' })).toThrow('invalid external rule id');
    expect(() => defineExternalRule({ ...external, code: '' })).toThrow('invalid external rule id');
    expect(() => defineExternalRule({ ...external, templates: {} })).toThrow('no message templates');
    expect([isExternalRuleId('lint/x'), isExternalRuleId('RV-001'), isExternalRuleId('/x')]).toEqual([
      true,
      false,
      false,
    ]);
  });
});

describe('createRuleRegistry', () => {
  const a = defineRule(spec);
  const b = defineRule({ ...spec, id: 'XX-002' });
  const c = defineRule({ ...spec, id: 'YY-001' });
  const registry = createRuleRegistry([c, b, a]);

  it('sorts by id and looks rules up', () => {
    expect(registry.size).toBe(3);
    expect(registry.all().map((rule) => rule.id)).toEqual(['XX-001', 'XX-002', 'YY-001']);
    expect(registry.get('XX-002')).toBe(b);
    expect(registry.get('ZZ-001')).toBeUndefined();
    expect(registry.require('YY-001')).toBe(c);
    expect(() => registry.require('ZZ-001')).toThrow('rule not registered');
  });

  it('selects by id, family and family wildcard', () => {
    expect(registry.select('XX-002')).toEqual([b]);
    expect(registry.select('XX').map((rule) => rule.id)).toEqual(['XX-001', 'XX-002']);
    expect(registry.select('XX-*')).toHaveLength(2);
    expect(registry.select('ZZ')).toEqual([]);
  });

  it('extends immutably and refuses duplicates', () => {
    const extended = registry.with([defineRule({ ...spec, id: 'ZZ-001' })]);
    expect(extended.size).toBe(4);
    expect(registry.size).toBe(3);
    expect(() => registry.with([a])).toThrow('duplicate rule id');
  });
});

describe('core rules', () => {
  it('are all registered with well-formed templates', () => {
    expect(CORE_REGISTRY.size).toBe(CORE_RULES.length);
    for (const rule of CORE_RULES) {
      for (const template of Object.values(rule.templates)) {
        expect(template).toMatch(/^([A-Z-]|aspec |git )/);
        expect(template).toMatch(/\.$/);
      }
    }
  });
});
