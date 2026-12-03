/**
 * The Redocly adapter (AD §11.2 step 5, §16.5): `@redocly/openapi-core` lints the assembled document in memory — no
 * file is read, an external reference is refused — with the rules of `ENGINE_MAP` only. Problems come back as the
 * Redocly rule id, the assembled-document pointer and Redocly's message (API content: it goes in `actual`).
 */
import { BaseResolver, Source, createConfig, lintDocument } from '@redocly/openapi-core';
import { clone, type JsonObject } from '../util/index.ts';
import { AMBIGUOUS_PATHS_RULE, IDENTICAL_PATHS_RULE } from './ambiguousPaths.ts';
import { BY_REDOCLY_ID, ENGINE_MAP } from './engineRules.ts';

export interface EngineProblem {
  /** Redocly rule id */
  readonly code: string;
  /** JSON Pointer in the assembled document */
  readonly pointer: string;
  readonly message: string;
}

const DOCUMENT_REF = '/aspec/assembled.json';
/** Reported for a reference the resolver refused; unmapped, so dropped by the engine stage (never a tree reference). */
const UNRESOLVED = 'no-unresolved-refs';

/** A resolver that never loads anything: the assembled document holds only internal references. */
class RefusingResolver extends BaseResolver {
  override loadExternalRef(): Promise<Source> {
    return Promise.reject(new Error('aspec: external references are refused'));
  }
}

/** Built-in rules aspec runs as its own plugin rules (same problems, faster): built-in id → plugin rule id. */
const REPLACED: ReadonlyMap<string, string> = new Map([
  ['no-ambiguous-paths', 'aspec/no-ambiguous-paths'],
  ['no-identical-paths', 'aspec/no-identical-paths'],
]);
const BUILT_IN: ReadonlyMap<string, string> = new Map([...REPLACED].map(([code, replaced]) => [replaced, code]));
/** In the order the built-in rules report on the same path */
const PLUGIN = {
  id: 'aspec',
  rules: { oas3: { 'no-identical-paths': IDENTICAL_PATHS_RULE, 'no-ambiguous-paths': AMBIGUOUS_PATHS_RULE } },
};

/** The Redocly rule ids aspec runs, each as an error (levels come from the aspec rules). */
export function engineRuleConfig(): Record<string, 'error'> {
  const mapped = ENGINE_MAP.flatMap((rule) =>
    rule.redocly.map((code) => [REPLACED.get(code) ?? code, 'error'] as const),
  );
  return Object.fromEntries([...mapped, [UNRESOLVED, 'error'] as const]);
}

/** The assembled-document pointer of a problem location (`#/a/b` → `/a/b`). */
export function pointerOf(location: { readonly pointer?: string | undefined } | undefined): string {
  const pointer = location?.pointer ?? '#';
  return pointer.startsWith('#') ? pointer.slice(1) : pointer;
}

/** Lints an assembled document with the engine rules. */
export async function lintAssembled(document: JsonObject): Promise<readonly EngineProblem[]> {
  const config = await createConfig({ extends: [], plugins: [PLUGIN], rules: engineRuleConfig() });
  const parsed = clone(document);
  const source = new Source(DOCUMENT_REF, JSON.stringify(parsed));
  const problems = await lintDocument({
    document: { source, parsed },
    config,
    externalRefResolver: new RefusingResolver(),
  });
  return problems.map((problem) => ({
    code: BUILT_IN.get(problem.ruleId) ?? problem.ruleId,
    pointer: pointerOf(problem.location[0]),
    message: problem.message,
  }));
}

/** An error-level problem of the lint engine on a document: the aspec rule, the Redocly rule and the pointer. */
export interface EngineError {
  readonly rule: string;
  readonly code: string;
  readonly pointer: string;
}

/**
 * The problems of the engine rules whose aspec level is E (AD §14.2 step 8: a bundle output is validated with the OA
 * rules of the lint engine). Unmapped Redocly rules are left out, as in the engine stage.
 */
export async function engineErrors(document: JsonObject): Promise<readonly EngineError[]> {
  return (await lintAssembled(document)).flatMap((problem) => {
    const rule = BY_REDOCLY_ID.get(problem.code);
    return rule?.level === 'E' ? [{ rule: rule.id, code: problem.code, pointer: problem.pointer }] : [];
  });
}
