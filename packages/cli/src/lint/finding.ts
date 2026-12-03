/**
 * Creating check findings: the rule definition, the range of the pointer in its file (or its nearest ancestor's), and
 * the API context of an endpoint file (its `operationId` and route), which `--endpoint` filters on.
 */
import type { Assembled } from '../assemble/index.ts';
import { formatRoute, type Tree } from '../layout/index.ts';
import {
  CORE_RULES,
  createFinding,
  createRuleRegistry,
  type ApiContext,
  type Finding,
  type FindingInput,
  type SourceRange,
} from '../report/index.ts';
import { RV_RULES } from '../revision/index.ts';
import { optional } from '../util/index.ts';
import { LINT_RULES } from './rules.ts';

const REGISTRY = createRuleRegistry([...CORE_RULES, ...RV_RULES, ...LINT_RULES]);

/** The range of a pointer in a tree file, or of its nearest ancestor that has one. */
export function rangeIn(tree: Tree, file: string, pointer: string): SourceRange | undefined {
  const ranges = tree.files.get(file)?.ranges;
  if (ranges === undefined) return undefined;
  for (let at = pointer; ; at = at.slice(0, Math.max(0, at.lastIndexOf('/')))) {
    const range = ranges.get(at);
    if (range !== undefined || at === '') return range;
  }
}

/** The API context of a finding in an endpoint file. */
export function endpointContext(tree: Tree, file: string | undefined): ApiContext | undefined {
  const entry = file === undefined ? undefined : tree.files.get(file);
  if (entry?.kind !== 'endpoint' || entry.name === undefined) return undefined;
  return {
    endpoint: entry.name,
    ...optional('route', entry.route === undefined ? undefined : formatRoute(entry.route)),
  };
}

/** The tree location of a pointer of the assembled document, through the origin index (empty when unmapped). */
export function originLocation(
  assembled: Assembled,
  pointer: string,
): Pick<FindingInput, 'file' | 'pointer' | 'range'> {
  const origin = assembled.origins.lookup(pointer);
  if (origin === undefined) return {};
  return { file: origin.file, pointer: origin.pointer, ...optional('range', origin.range) };
}

/** A finding of a check rule located in the tree (range and endpoint context filled in when absent). */
export function treeFinding(tree: Tree, rule: string, input: FindingInput): Finding {
  const { file, pointer } = input;
  const range = input.range ?? (file === undefined ? undefined : rangeIn(tree, file, pointer ?? ''));
  const context = input.context ?? endpointContext(tree, file);
  return createFinding(REGISTRY.require(rule), {
    ...input,
    ...optional('range', range),
    ...optional('context', context),
  });
}
