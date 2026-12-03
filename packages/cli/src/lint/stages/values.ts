/**
 * Values against their schemas, on the assembled document (AD §11.3 SC-013, EX rules): a schema `default` and every
 * schema `examples` item validate against the schema; media type, parameter and header `example` and `examples/*\/value`
 * validate against the position's `schema`. Findings map back through the origin index to the tree file and line.
 *
 * A value at a position of an operation or webhook validates against the position-filtered document the render bundle
 * publishes (AD §5.2 rule 3, §14.2 step 5, compose's `filterByPosition`): `readOnly` properties are not part of a
 * request and `writeOnly` properties not part of a response (swapped in callbacks and webhooks), so neither is
 * required there. Component schemas (`examples`, `default`) are neutral and validate against the assembled document.
 */
import type { Assembled } from '../../assemble/index.ts';
import { filterByPosition } from '../../compose/index.ts';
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
  optional,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import { cached } from '../cache.ts';
import { originLocation, treeFinding } from '../finding.ts';
import { PARSED_TREE, RESOLVED_REFERENCES } from '../requirements.ts';
import type { Stage } from '../types.ts';
import { documentValidator, type DocumentValidator, type ValueViolation } from '../validator.ts';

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
type Outcome = readonly ValueViolation[] | null;

/** The cache entries' kind; `values-v2` since violations name the missing property and positions are filtered. */
const CACHE_KIND = 'values-v2';

function violationOf(value: Json): ValueViolation | undefined {
  if (!isJsonObject(value)) return undefined;
  const pointer = getProp(value, 'pointer');
  const keyword = getProp(value, 'keyword');
  const property = getProp(value, 'property');
  if (!isString(pointer) || !isString(keyword) || (property !== undefined && !isString(property))) return undefined;
  return { pointer, keyword, ...optional('property', property) };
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

/** Whether a schema pointer is a component's (neutral) rather than at a position of an operation or webhook. */
function isNeutral(pointer: string): boolean {
  return pointer.startsWith('/components/');
}

function validated(document: JsonObject, checks: readonly Check[]): Outcome[] {
  const neutral = documentValidator(document);
  let positioned: DocumentValidator | undefined;
  const validatorOf = (check: Check): DocumentValidator =>
    isNeutral(check.schema) ? neutral : (positioned ??= documentValidator(filterByPosition(document).document));
  return checks.map((check) => validatorOf(check).validate(check.schema, check.value) ?? null);
}

function violationJson(violation: ValueViolation): Json {
  return { pointer: violation.pointer, keyword: violation.keyword, ...optional('property', violation.property) };
}

function checkFinding(scope: Scope, check: Check, violations: Outcome): Finding[] {
  if (violations === null || violations.length === 0) return [];
  const template = check.rule === 'SC-013' ? 'default-invalid' : 'invalid';
  const related = [{ ...originLocation(scope.assembled, check.schema), role: 'schema' }];
  return [
    treeFinding(scope.tree, check.rule, {
      template,
      ...originLocation(scope.assembled, check.at),
      actual: { value: check.value, violations: violations.map(violationJson) },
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
      { kind: CACHE_KIND, input: assembled.document },
      {
        compute: () => validated(assembled.document, checks),
        accept: cachedOutcomes(checks),
        store: (list) => list.map((outcome) => (outcome === null ? null : outcome.map(violationJson))),
      },
    );
    return { findings: checks.flatMap((check, index) => checkFinding(scope, check, outcomes[index] ?? null)) };
  },
};
