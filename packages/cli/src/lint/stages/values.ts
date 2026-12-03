/**
 * Values against their schemas, on the assembled document (AD §11.3 SC-013, EX rules): a schema `default` and every
 * schema `examples` item validate against the schema; media type, parameter and header `example` and `examples/*\/value`
 * validate against the position's `schema`. Findings map back through the origin index to the tree file and line.
 */
import type { Assembled } from '../../assemble/index.ts';
import type { Tree } from '../../layout/index.ts';
import { ROOT_CONTEXTS, isSchemaContext, walkContexts, type ContextNode } from '../../oas/index.ts';
import type { Finding } from '../../report/index.ts';
import {
  childPointer,
  getObject,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  type Json,
  type SchemaViolation,
} from '../../util/index.ts';
import { cached } from '../cache.ts';
import { originLocation, treeFinding } from '../finding.ts';
import { PARSED_TREE, RESOLVED_REFERENCES } from '../requirements.ts';
import type { Stage } from '../types.ts';
import { documentValidator, type DocumentValidator } from '../validator.ts';

interface Check {
  readonly rule: 'SC-013' | 'EX-005';
  /** Pointer of the schema in the assembled document */
  readonly schema: string;
  /** Pointer of the value in the assembled document */
  readonly at: string;
  readonly value: Json;
}

const EXAMPLE_HOLDERS: ReadonlySet<string> = new Set(['MediaType', 'Parameter', 'Header']);

function schemaChecks(node: ContextNode): Check[] {
  if (!isJsonObject(node.value)) return [];
  const fallback = getProp(node.value, 'default');
  const examples = getProp(node.value, 'examples');
  const defaults: Check[] =
    fallback === undefined
      ? []
      : [{ rule: 'SC-013', schema: node.pointer, at: childPointer(node.pointer, 'default'), value: fallback }];
  const items: Check[] = (isJsonArray(examples) ? examples : []).map((value, index) => ({
    rule: 'EX-005',
    schema: node.pointer,
    at: childPointer(childPointer(node.pointer, 'examples'), index),
    value,
  }));
  return [...defaults, ...items];
}

function holderChecks(node: ContextNode): Check[] {
  if (!isJsonObject(node.value) || getProp(node.value, 'schema') === undefined) return [];
  const schema = childPointer(node.pointer, 'schema');
  const example = getProp(node.value, 'example');
  const single: Check[] =
    example === undefined
      ? []
      : [{ rule: 'EX-005', schema, at: childPointer(node.pointer, 'example'), value: example }];
  const named = Object.entries(getObject(node.value, 'examples') ?? {}).flatMap(([name, entry]): Check[] => {
    const value = isJsonObject(entry) ? getProp(entry, 'value') : undefined;
    const at = childPointer(childPointer(childPointer(node.pointer, 'examples'), name), 'value');
    return value === undefined ? [] : [{ rule: 'EX-005', schema, at, value }];
  });
  return [...single, ...named];
}

function checksOf(node: ContextNode): Check[] {
  if (isSchemaContext(node.context)) return schemaChecks(node);
  const holder = node.context.kind === 'object' && EXAMPLE_HOLDERS.has(node.context.type);
  return holder ? holderChecks(node) : [];
}

interface Scope {
  readonly tree: Tree;
  readonly assembled: Assembled;
}

/** The violations of every check: `null` when its schema does not compile. */
type Outcome = readonly SchemaViolation[] | null;

function violationOf(value: Json): SchemaViolation | undefined {
  if (!isJsonObject(value)) return undefined;
  const pointer = getProp(value, 'pointer');
  const keyword = getProp(value, 'keyword');
  return isString(pointer) && isString(keyword) ? { pointer, keyword } : undefined;
}

function outcomeOf(value: Json): Outcome | undefined {
  if (value === null) return null;
  if (!isJsonArray(value)) return undefined;
  const violations = value.flatMap((item) => violationOf(item) ?? []);
  return violations.length === value.length ? violations : undefined;
}

function complete(outcomes: readonly (Outcome | undefined)[]): outcomes is readonly Outcome[] {
  return outcomes.every((outcome) => outcome !== undefined);
}

/** The cached outcomes, when the entry has one per check. */
function cachedOutcomes(checks: readonly Check[]): (value: Json) => readonly Outcome[] | undefined {
  return (value) => {
    if (!isJsonArray(value) || value.length !== checks.length) return undefined;
    const outcomes = value.map(outcomeOf);
    return complete(outcomes) ? outcomes : undefined;
  };
}

function validated(validator: DocumentValidator, checks: readonly Check[]): Outcome[] {
  return checks.map((check) => validator.validate(check.schema, check.value) ?? null);
}

function checkFinding(scope: Scope, check: Check, violations: Outcome): Finding[] {
  if (violations === null || violations.length === 0) return [];
  const template = check.rule === 'SC-013' ? 'default-invalid' : 'invalid';
  const related = [{ ...originLocation(scope.assembled, check.schema), role: 'schema' }];
  return [
    treeFinding(scope.tree, check.rule, {
      template,
      ...originLocation(scope.assembled, check.at),
      actual: { value: check.value, violations: violations.map((v) => ({ pointer: v.pointer, keyword: v.keyword })) },
      related,
    }),
  ];
}

export const VALUES_STAGE: Stage = {
  id: 'values',
  rules: ['SC-013', 'EX-005'],
  needs: [PARSED_TREE, RESOLVED_REFERENCES],
  mandatory: true,
  async run(ctx) {
    const assembled = ctx.assembled();
    const scope: Scope = { tree: ctx.tree, assembled };
    const checks = [...walkContexts(assembled.document, ROOT_CONTEXTS.openapi)].flatMap(checksOf);
    const outcomes = await cached(
      ctx.cache,
      { kind: 'values', input: assembled.document },
      {
        compute: () => validated(documentValidator(assembled.document), checks),
        accept: cachedOutcomes(checks),
        store: (list) => list.map((outcome) => (outcome === null ? null : outcome.map((item) => ({ ...item })))),
      },
    );
    return { findings: checks.flatMap((check, index) => checkFinding(scope, check, outcomes[index] ?? null)) };
  },
};
