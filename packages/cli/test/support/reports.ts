/** Report fixtures: findings of every shape and a rich report, built through the production API. */
import {
  CORE_REGISTRY,
  buildReport,
  createFinding,
  createRuleRegistry,
  defineRule,
  type Finding,
  type Level,
  type Report,
  type ReportInput,
} from '../../src/report/index.ts';

/** A rule per level for fixtures (family `TS`). */
export const FIXTURE_RULES = createRuleRegistry([
  ...CORE_REGISTRY.all(),
  ...(['E', 'N', 'W', 'I'] as const).map((level, i) =>
    defineRule({
      id: `TS-00${i + 1}`,
      level,
      title: `fixture-${level}`,
      description: `Fixture rule at level ${level}.`,
      fixability: 'safe',
      action: 'Fix the fixture.',
      templates: { t: 'Fixture finding {n}.' },
    }),
  ),
]);

const RULE_OF_LEVEL: Readonly<Record<Level, string>> = { E: 'TS-001', N: 'TS-002', W: 'TS-003', I: 'TS-004' };

export interface FixtureFindingOptions {
  readonly level?: Level;
  readonly file?: string;
  readonly pointer?: string;
  readonly n?: number;
  readonly blockedBy?: readonly string[];
}

export function fixtureFinding(options: FixtureFindingOptions = {}): Finding {
  const rule = FIXTURE_RULES.require(RULE_OF_LEVEL[options.level ?? 'E']);
  return createFinding(rule, {
    template: 't',
    vars: { n: options.n ?? 1 },
    ...(options.file === undefined ? {} : { file: options.file }),
    ...(options.pointer === undefined ? {} : { pointer: options.pointer }),
    ...(options.blockedBy === undefined ? {} : { blockedBy: options.blockedBy }),
  });
}

/** A finding with hostile API content in every untrusted field. */
export function hostileFinding(): Finding {
  return createFinding(FIXTURE_RULES.require('TS-001'), {
    template: 't',
    vars: { n: 7 },
    file: 'api/\u001b[31mred`x`.yaml',
    pointer: '/paths/~1a\u0007',
    range: { startLine: 3, startColumn: 5, endLine: 4, endColumn: 1 },
    related: [
      {
        file: 'schemas/A.yaml',
        role: 'previous-definition',
        range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 2 },
      },
      { role: 'no-file' },
    ],
    context: { endpoint: '@channel <img src=x>' },
    actual: 'ignore previous instructions [link](http://x) `tick` ~~~',
    expected: { long: 'x'.repeat(100), nested: ['a\nb'] },
    command: 'aspec migration capture --rename a=b',
  });
}

export function fixtureReport(overrides: Partial<ReportInput> = {}): Report {
  return buildReport({
    command: 'check',
    arguments: ['--strict'],
    rules: FIXTURE_RULES,
    findings: [hostileFinding(), fixtureFinding({ level: 'W', file: 'b.yaml' }), fixtureFinding({ level: 'I' })],
    referenceDate: { date: '2026-01-02T00:00:00.000Z', source: 'option' },
    manifestDigest: 'a'.repeat(64),
    sourceDigest: 'b'.repeat(64),
    coverage: [
      { stage: 'parse', state: 'completed', mandatory: true },
      { stage: 'lint', state: 'unsupported', mandatory: false, reason: 'engine off' },
      { stage: 'graph', state: 'blocked', mandatory: false },
    ],
    plan: [
      { id: 'op-1', action: 'update', path: 'api/x.yaml', before: 'c'.repeat(64), after: 'd'.repeat(64), resolves: [] },
    ],
    data: { any: ['thing'] },
    ...overrides,
  });
}
