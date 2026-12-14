/**
 * The lint engine: `@api-spec/lint` lints the assembled document in memory with the Redocly rules of `ENGINE_MAP` (and
 * `no-unresolved-refs`), compiled once as a `redocly.yaml` without a preset, and reports what Redocly CLI 2.87.0
 * reports. No file is read: a reference to another document is reported as `no-unresolved-refs`, which no aspec rule
 * maps, so the engine stage drops it. Problems come back as the Redocly rule id, the assembled-document pointer and the
 * rule's message (API content: it goes in `actual`). The linter is loaded on first use, so commands that never lint
 * do not load it.
 */
import type { LoadedRuleset, RedoclyRuleSeverity } from '@api-spec/lint/internal';
import type { JsonObject } from '../util/index.ts';
import { BY_REDOCLY_ID, ENGINE_MAP } from './engineRules.ts';

export interface EngineProblem {
  /** Redocly rule id */
  readonly code: string;
  /** JSON Pointer in the assembled document */
  readonly pointer: string;
  readonly message: string;
}

/** The assembled document's name: the source of every problem, never read. */
const DOCUMENT_SOURCE = '/aspec/assembled.json';
/** Reported for a reference to another document; unmapped, so dropped by the engine stage (never a tree reference). */
const UNRESOLVED = 'no-unresolved-refs';

/** The Redocly rule ids aspec runs, each as an error (levels come from the aspec rules). */
export function engineRuleConfig(): Record<string, RedoclyRuleSeverity> {
  const ids = [...ENGINE_MAP.flatMap((rule) => rule.redocly), UNRESOLVED];
  return Object.fromEntries(ids.map((code) => [code, 'error'] as const));
}

let ruleset: Promise<LoadedRuleset> | undefined;

/** The engine rules, compiled on first use. */
function engineRuleset(): Promise<LoadedRuleset> {
  ruleset ??= import('@api-spec/lint/internal').then(({ redoclyRuleset }) => redoclyRuleset(engineRuleConfig()));
  return ruleset;
}

/** The assembled-document pointer of a problem: the linter's RFC 6901 pointer, the root written `/` as Redocly does. */
export const pointerOf = (pointer: string): string => (pointer === '' ? '/' : pointer);

/** Lints an assembled document with the engine rules. */
export async function lintAssembled(document: JsonObject): Promise<readonly EngineProblem[]> {
  const [{ lintDocument }, loaded] = await Promise.all([import('@api-spec/lint/embed'), engineRuleset()]);
  const report = await lintDocument({ data: document, source: DOCUMENT_SOURCE }, { ruleset: loaded });
  return report.results.map((result) => ({
    code: result.code,
    pointer: pointerOf(result.pointer),
    message: result.message,
  }));
}

/** An error-level problem of the lint engine on a document: the aspec rule, the Redocly rule and the pointer. */
export interface EngineError {
  readonly rule: string;
  readonly code: string;
  readonly pointer: string;
}

/**
 * The problems of the engine rules whose aspec level is E (a bundle output is validated with the OA
 * rules of the lint engine). Unmapped Redocly rules are left out, as in the engine stage.
 */
export async function engineErrors(document: JsonObject): Promise<readonly EngineError[]> {
  return (await lintAssembled(document)).flatMap((problem) => {
    const rule = BY_REDOCLY_ID.get(problem.code);
    return rule?.level === 'E' ? [{ rule: rule.id, code: problem.code, pointer: problem.pointer }] : [];
  });
}
