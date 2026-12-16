/**
 * The lint engine: `@api-spec/lint` lints the assembled document in memory with the native rules of `ENGINE_MAP` (and
 * `ref-resolvable`), compiled once, every one at error severity (levels come from the aspec rules). No file is read: a
 * reference to another document is reported by `ref-resolvable`, which no aspec rule maps, so the engine stage drops
 * it. Problems come back as the native rule id, the assembled-document pointer and the rule's message (API content: it
 * goes in `actual`). The linter is loaded on first use, so commands that never lint do not load it.
 */
import type { LoadedRuleset } from '@api-spec/lint/internal';
import type { JsonObject } from '../util/index.ts';
import { BY_NATIVE_ID, ENGINE_MAP } from './engineRules.ts';

export interface EngineProblem {
  /** Native rule id */
  readonly code: string;
  /** JSON Pointer in the assembled document */
  readonly pointer: string;
  readonly message: string;
}

/** The assembled document's name: the source of every problem, never read. */
const DOCUMENT_SOURCE = '/aspec/assembled.json';
/** Reports a reference to another document; unmapped, so dropped by the engine stage (never a tree reference). */
const UNRESOLVED = 'ref-resolvable';

/** The native rule ids aspec runs. */
export function engineRuleIds(): readonly string[] {
  return [...ENGINE_MAP.flatMap((rule) => rule.native), UNRESOLVED];
}

let ruleset: Promise<LoadedRuleset> | undefined;

/** The engine rules, compiled on first use. */
function engineRuleset(): Promise<LoadedRuleset> {
  ruleset ??= import('@api-spec/lint/internal').then(({ nativeRuleset }) => nativeRuleset(engineRuleIds()));
  return ruleset;
}

/** The assembled-document pointer of a problem: the linter's RFC 6901 pointer, the root written `/`. */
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

/** An error-level problem of the lint engine on a document: the aspec rule, the native rule and the pointer. */
export interface EngineError {
  readonly rule: string;
  readonly code: string;
  readonly pointer: string;
}

/**
 * The problems of the engine rules whose aspec level is E (a bundle output is validated with the OA
 * rules of the lint engine). Unmapped native rules are left out, as in the engine stage.
 */
export async function engineErrors(document: JsonObject): Promise<readonly EngineError[]> {
  return (await lintAssembled(document)).flatMap((problem) => {
    const rule = BY_NATIVE_ID.get(problem.code);
    return rule?.level === 'E' ? [{ rule: rule.id, code: problem.code, pointer: problem.pointer }] : [];
  });
}
