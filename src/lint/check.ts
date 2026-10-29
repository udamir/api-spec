/**
 * `runCheck` — the lint entry point other tracks call (contract in ./types.ts, DD §6.10).
 */
import type { Tree } from '../layout/tree.ts';
import type { CheckOptions, CheckResult } from './types.ts';
import { Registry, type RuleDefinition } from './registry.ts';
import { runRules, type RunOutput } from './runner.ts';
import { TREE_RULES } from './rules/tree.ts';
import { GRAPH_RULES } from './rules/graph.ts';
import { LINK_RULES } from './rules/links.ts';
import { SCHEMA_RULES } from './rules/schema.ts';
import { FORMAT_RULES } from './rules/format.ts';
import { ASSEMBLED_RULES } from './rules/assembled.ts';
import { MODEL_RULES } from './rules/model.ts';
import { CHANGE_RULES } from './rules/change.ts';

export const BUILTIN_RULES: RuleDefinition[] = [...TREE_RULES, ...GRAPH_RULES, ...LINK_RULES, ...SCHEMA_RULES, ...FORMAT_RULES, ...ASSEMBLED_RULES, ...MODEL_RULES, ...CHANGE_RULES];

let builtin: Registry | undefined;

/** The built-in registry, validated once (unique IDs, acyclic dependsOn, documented rules). */
export function defaultRegistry(): Registry {
  return (builtin ??= new Registry(BUILTIN_RULES));
}

export function registryWith(extra: RuleDefinition[]): Registry {
  if (!extra.length) return defaultRegistry();
  return new Registry([...BUILTIN_RULES, ...extra], { docExempt: new Set(extra.map((r) => r.id)) });
}

/** Run every rule on the tree (full graph always built) and return findings, coverage and pass/fail. */
export async function runCheck(tree: Tree, opts: CheckOptions = {}): Promise<CheckResult> {
  return (await runCheckDetailed(tree, opts)).result;
}

/** runCheck plus the rule context and per-rule findings (used by `fix`). */
export async function runCheckDetailed(tree: Tree, opts: CheckOptions = {}): Promise<RunOutput> {
  const reg = registryWith((opts.extraRules ?? []) as RuleDefinition[]);
  return runRules(tree, reg, opts);
}
