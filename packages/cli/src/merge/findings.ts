/**
 * Findings of a driver run: one MG finding per open conflict (at the marker region, the identity path as pointer, the
 * three values as `actual`), MG-011 for automatic decisions, MG-009 for the line-merge fallback. Values are API
 * content and go only in typed fields.
 */
import { createFinding, createRuleRegistry, type Finding, type RuleDef } from '../report/index.ts';
import { optional, type JsonObject } from '../util/index.ts';
import type { DriverOutcome } from './driver.ts';
import { VERSION_SLOT } from './places.ts';
import { MERGE_RULES, REBASE_ACTION } from './rules.ts';
import type { ConflictRule, RenderedConflict } from './types.ts';

const RULES = createRuleRegistry(MERGE_RULES);

const TEMPLATES: Readonly<Record<ConflictRule, string>> = {
  'MG-001': 'value',
  'MG-002': 'removed-changed',
  'MG-003': 'added',
  'MG-006': 'reorder',
  'MG-007': 'text',
  'MG-013': 'linked',
};

function rule(id: string): RuleDef {
  return RULES.require(id);
}

function templateOf(conflict: RenderedConflict): string {
  if (conflict.derived) return 'derived';
  return conflict.detail?.startsWith('comment-') === true ? 'comment' : TEMPLATES[conflict.rule];
}

/** An identity path as written in the file: the version slot of a model file becomes its version key. */
export function displayPath(path: string, version: string | undefined): string {
  const slot = `/${VERSION_SLOT}`;
  return version === undefined || !path.startsWith(slot) ? path : `/${version}${path.slice(slot.length)}`;
}

function conflictFinding(outcome: DriverOutcome, conflict: RenderedConflict): Finding {
  const actual: JsonObject = { ...conflict.values, ...optional('nodes', conflict.nodes) };
  const { start, end } = conflict.lines;
  return createFinding(rule(conflict.rule), {
    template: templateOf(conflict),
    file: outcome.path,
    pointer: displayPath(conflict.path, outcome.version),
    range: { startLine: start, startColumn: 1, endLine: end, endColumn: 1 },
    actual,
    ...(conflict.derived ? { action: REBASE_ACTION, command: 'aspec rebase' } : {}),
  });
}

/** The findings of a driver run. */
export function driverFindings(outcome: DriverOutcome): Finding[] {
  const fallback =
    outcome.fallback === undefined
      ? []
      : [createFinding(rule('MG-009'), { template: outcome.fallback, file: outcome.path })];
  const events = outcome.events.map((event) =>
    createFinding(rule('MG-011'), {
      template: event.detail,
      file: outcome.path,
      pointer: displayPath(event.path, outcome.version),
      ...optional('actual', event.side),
    }),
  );
  return [...fallback, ...outcome.conflicts.map((conflict) => conflictFinding(outcome, conflict)), ...events];
}
