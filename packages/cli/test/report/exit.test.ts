import { describe, expect, it } from 'vite-plus/test';
import type { ExitCondition } from '../../src/util/index.ts';
import {
  CORE_REGISTRY,
  createFinding,
  defineRule,
  deriveExit,
  EXIT_PRECEDENCE,
  selectExit,
  type Level,
} from '../../src/report/index.ts';

function findingAt(level: Level, rule = 'XX-001'): ReturnType<typeof createFinding> {
  const def = defineRule({
    id: rule,
    level,
    title: 't',
    description: 'd',
    fixability: 'manual',
    action: 'a',
    templates: { t: 'T.' },
  });
  return createFinding(def, { template: 't' });
}

function conditionOf(rule: string): ExitCondition | undefined {
  return CORE_REGISTRY.get(rule)?.condition;
}

const noOverride = (): ExitCondition | undefined => undefined;

describe('selectExit', () => {
  it('follows the exit code precedence', () => {
    expect(selectExit([])).toEqual({ code: 0, condition: 'success' });
    expect(selectExit(['findings', 'normalization'])).toEqual({ code: 1, condition: 'findings' });
    expect(selectExit(['conflicts', 'findings'])).toEqual({ code: 7, condition: 'conflicts' });
    expect(selectExit(['incomplete', 'conflicts'])).toEqual({ code: 6, condition: 'incomplete' });
    expect(selectExit(['missing', 'incomplete'])).toEqual({ code: 3, condition: 'missing' });
    expect(selectExit(['config', 'missing'])).toEqual({ code: 2, condition: 'config' });
    expect(selectExit(['internal', 'config'])).toEqual({ code: 4, condition: 'internal' });
    expect(selectExit(['cancelled', 'internal'])).toEqual({ code: 130, condition: 'cancelled' });
    expect(selectExit(['normalization'])).toEqual({ code: 5, condition: 'normalization' });
    expect(EXIT_PRECEDENCE.at(-1)).toBe('success');
  });
});

describe('deriveExit', () => {
  it('maps levels to conditions', () => {
    expect(deriveExit({ findings: [findingAt('E')], conditionOf: noOverride }).code).toBe(1);
    expect(deriveExit({ findings: [findingAt('N')], conditionOf: noOverride }).code).toBe(5);
    expect(deriveExit({ findings: [findingAt('W')], conditionOf: noOverride }).code).toBe(0);
    expect(deriveExit({ findings: [findingAt('W')], strict: true, conditionOf: noOverride }).code).toBe(1);
    expect(deriveExit({ findings: [findingAt('I')], strict: true, conditionOf: noOverride }).code).toBe(0);
  });

  it('applies rule overrides, command conditions and coverage', () => {
    const config = createFinding(CORE_REGISTRY.require('IN-006'), { template: 'invalid-option' });
    expect(deriveExit({ findings: [config, findingAt('E')], conditionOf }).code).toBe(2);
    expect(deriveExit({ findings: [], conditions: ['conflicts'], conditionOf }).code).toBe(7);
    const failed = { stage: 'lint', state: 'failed', mandatory: true } as const;
    expect(deriveExit({ findings: [], coverage: [failed], conditionOf }).code).toBe(6);
    expect(deriveExit({ findings: [], coverage: [{ ...failed, mandatory: false }], conditionOf }).code).toBe(0);
  });

  it('lets informational commands pass despite findings but not despite failures', () => {
    expect(
      deriveExit({ findings: [findingAt('E'), findingAt('N')], informational: true, conditionOf: noOverride }),
    ).toEqual({ code: 0, condition: 'success' });
    expect(
      deriveExit({ findings: [], conditions: ['missing'], informational: true, conditionOf: noOverride }).code,
    ).toBe(3);
  });
});
