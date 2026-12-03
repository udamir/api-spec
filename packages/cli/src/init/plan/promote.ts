/**
 * Step 7 of the pipeline (AD §8.3, §5.5): the tree has no same-file pointers and no `$defs`, so every schema reference
 * to a node that is not a whole component (`#/components/schemas/Order/properties/id`, `#/paths/…/schema`), and every
 * `$defs` entry (of the input or of a bundled external file), becomes a named component schema. The original node
 * stays where it is (a reference target inside another schema keeps its inline copy); references are rewritten to the
 * new component. A schema reference that names the whole document or nothing is RF-002.
 */
import type { PlannedChange } from '../../compare/index.ts';
import { isSchemaContext } from '../../oas/index.ts';
import { pascalCase } from '../../layout/index.ts';
import type { Finding } from '../../report/index.ts';
import { asciiFold } from '../../store/index.ts';
import {
  childPointer,
  getObject,
  objectFromEntries,
  parsePointer,
  sortCodePoint,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import { InitStop, initFinding } from '../findings.ts';
import { componentName, internalPointer, nodeAt, schemaRef } from './refs.ts';
import {
  ROOT,
  SCHEMA,
  eachSchema,
  rewriteNodeRefs,
  schemaNodeRefs,
  transform,
  transformObject,
  type Visit,
} from './walk.ts';

export interface Promotion {
  readonly name: string;
  /** Pointer of the promoted node in the working document */
  readonly pointer: string;
}

export interface Promoted {
  readonly doc: JsonObject;
  readonly promotions: readonly Promotion[];
  readonly changes: readonly PlannedChange[];
}

const SKIPPED = new Set(['components', 'schemas', 'properties', '$defs', 'content', 'schema', 'paths', 'webhooks']);
const RENAMED: Readonly<Record<string, string>> = { items: 'Item', additionalProperties: 'Value' };

interface Targets {
  readonly doc: JsonObject;
  readonly targets: Map<string, Json>;
  readonly findings: Finding[];
}

function addTarget(state: Targets, ref: string, pointer: string): void {
  const target = internalPointer(ref);
  if (target === undefined || componentName(ref) !== undefined) return;
  const value = target === '' ? undefined : nodeAt(state.doc, target);
  if (value !== undefined) {
    state.targets.set(target, value);
    return;
  }
  const template = target === '' ? 'root-reference' : 'target-missing';
  state.findings.push(initFinding('RF-002', { template, pointer, actual: ref }));
}

function collectTargets(doc: JsonObject): Targets {
  const state: Targets = { doc, targets: new Map(), findings: [] };
  eachSchema(doc, ROOT, (node, pointer) => {
    for (const ref of schemaNodeRefs(node)) addTarget(state, ref, pointer);
    for (const [key, value] of Object.entries(getObject(node, '$defs') ?? {}))
      state.targets.set(childPointer(childPointer(pointer, '$defs'), key), value);
  });
  return state;
}

function words(pointer: string): string {
  const segments = (parsePointer(pointer) ?? []).filter((segment) => !SKIPPED.has(segment));
  return segments.map((segment) => RENAMED[segment] ?? pascalCase(segment)).join('');
}

/** A valid, unused component name for a promoted node. */
export function promotionName(pointer: string, taken: Set<string>): string {
  const base = words(pointer) || 'Schema';
  let name = base;
  for (let suffix = 2; taken.has(asciiFold(name)); suffix++) name = `${base}${suffix}`;
  taken.add(asciiFold(name));
  return name;
}

function cleaned(rewrite: (ref: string) => string): Visit {
  return (node, context) =>
    isSchemaContext(context)
      ? rewriteNodeRefs(objectFromEntries(Object.entries(node).filter(([key]) => key !== '$defs')), rewrite)
      : node;
}

/** Promotes non-component reference targets and `$defs` entries to component schemas. */
export function promoteTargets(doc: JsonObject): Promoted {
  const { targets, findings } = collectTargets(doc);
  if (findings.length > 0) throw new InitStop(findings);
  if (targets.size === 0) return { doc, promotions: [], changes: [] };
  const schemas = getObject(getObject(doc, 'components') ?? {}, 'schemas') ?? {};
  const taken = new Set(Object.keys(schemas).map(asciiFold));
  const found = sortCodePoint([...targets], ([pointer]) => pointer).map(([pointer, value]) => ({
    pointer,
    value,
    name: promotionName(pointer, taken),
  }));
  const promotions = found.map(({ pointer, name }): Promotion => ({ pointer, name }));
  const byPointer = new Map(promotions.map((promotion) => [promotion.pointer, schemaRef(promotion.name)]));
  const visit = cleaned((ref) => byPointer.get(internalPointer(ref) ?? '') ?? ref);
  const base = transformObject(doc, ROOT, visit);
  const added = found.map(({ name, value }): [string, Json] => [name, transform(value, SCHEMA, visit)]);
  const components = getObject(base, 'components') ?? {};
  const allSchemas = { ...getObject(components, 'schemas'), ...objectFromEntries(added) };
  return {
    doc: { ...base, components: { ...components, schemas: allSchemas } },
    promotions,
    changes: promotions.map((promotion): PlannedChange => ({
      type: 'promotion',
      name: promotion.name,
      source: promotion.pointer,
    })),
  };
}
