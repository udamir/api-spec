/**
 * The equality gate (AD §8.6, §11.4): two documents are turned into normalized effective models and must be equal after
 * the typed planned changes are applied to the before side; equality is never "no reported difference". The independent
 * checks that dereferencing would hide compare component names (with inline markers), discriminator value sets and
 * security requirements. Modes: `planned` accepts every planned change type; `preserve` accepts none (formatting and
 * spelling fixes). A failure lists every difference; the first is the first differing pointer on both sides, mapped
 * through the origin indexes to tree files and lines when they are given.
 */
import type { Origin, OriginIndex } from '../assemble/index.ts';
import { canonicalJson, sortCodePoint, type Json, type JsonObject } from '../util/index.ts';
import { firstDifference, type SourceDocs } from './difference.ts';
import { buildModel, type EffectiveModel } from './model.ts';
import type { ModelNode } from './node.ts';
import type { DiscriminatorFact } from './schema.ts';
import { applyToDocument, applyToFacts, type NameFacts, type PlannedChange, type PlannedProblem } from './planned.ts';

/** Equality gate modes implemented here; `migration` and `resolution` gates are built on them by later modules. */
export type EqualityMode = 'planned' | 'preserve';

export type DifferenceKind =
  | 'operation'
  | 'root'
  | 'scheme'
  | 'unused'
  | 'names'
  | 'discriminator'
  | 'security'
  | 'ref-sibling-conflict'
  | 'planned-change';

export interface DiffLocation {
  /** Pointer in the compared document */
  readonly pointer: string;
  /** Tree file, file pointer and range, when an origin index was given */
  readonly origin?: Origin;
}

export interface GateDifference {
  readonly kind: DifferenceKind;
  /** Route key, scheme name, component key, name inventory or keyword */
  readonly key: string;
  readonly before?: DiffLocation;
  readonly after?: DiffLocation;
  /** Typed details (missing and extra names, requirements, the refused planned change) */
  readonly detail?: Json;
}

export interface GateInput {
  readonly mode: EqualityMode;
  readonly before: JsonObject;
  readonly after: JsonObject;
  readonly planned?: readonly PlannedChange[];
  readonly beforeOrigins?: OriginIndex;
  readonly afterOrigins?: OriginIndex;
}

export interface GateResult {
  readonly equal: boolean;
  readonly mode: EqualityMode;
  /** Every difference; the first one is the gate's answer */
  readonly differences: readonly GateDifference[];
  /** The planned changes that were applied */
  readonly applied: readonly PlannedChange[];
}

interface Sides {
  readonly before: EffectiveModel;
  readonly after: EffectiveModel;
  readonly docs: SourceDocs;
  readonly beforeOrigins: OriginIndex | undefined;
  readonly afterOrigins: OriginIndex | undefined;
}

function located(pointer: string, origins: OriginIndex | undefined): DiffLocation {
  const origin = origins?.lookup(pointer);
  return origin === undefined ? { pointer } : { pointer, origin };
}

function pair(
  sides: Sides,
  at: { readonly kind: DifferenceKind; readonly key: string },
  nodes: readonly [ModelNode, ModelNode],
): GateDifference[] {
  const found = firstDifference(nodes[0], nodes[1], sides.docs);
  if (found === undefined) return [];
  return [
    { ...at, before: located(found.before, sides.beforeOrigins), after: located(found.after, sides.afterOrigins) },
  ];
}

function keyed(
  sides: Sides,
  kind: DifferenceKind,
  maps: readonly [ReadonlyMap<string, ModelNode>, ReadonlyMap<string, ModelNode>],
): GateDifference[] {
  const [before, after] = maps;
  const missing = [...before].filter(([key]) => !after.has(key));
  const added = [...after].filter(([key]) => !before.has(key));
  const both = [...before].flatMap(([key, node]) => {
    const other = after.get(key);
    return other === undefined ? [] : pair(sides, { kind, key }, [node, other]);
  });
  const differences: GateDifference[] = [
    ...missing.map(([key, node]): GateDifference => ({
      kind,
      key,
      before: located(node.src, sides.beforeOrigins),
      detail: 'missing-after',
    })),
    ...added.map(([key, node]): GateDifference => ({
      kind,
      key,
      after: located(node.src, sides.afterOrigins),
      detail: 'added-after',
    })),
    ...both,
  ];
  return sortCodePoint(differences, (difference) => difference.key);
}

/** Unused components: schemas are covered by the name inventory; planned removals are expected to be gone. */
function unusedDifferences(sides: Sides, removed: ReadonlySet<string>): GateDifference[] {
  const filter = (map: ReadonlyMap<string, ModelNode>): ReadonlyMap<string, ModelNode> =>
    new Map([...map].filter(([key]) => !removed.has(key)));
  return keyed(sides, 'unused', [filter(sides.before.unused), filter(sides.after.unused)]).filter(
    (difference) => !(difference.key.startsWith('schemas/') && difference.detail !== undefined),
  );
}

function setDifference(
  kind: DifferenceKind,
  key: string,
  sets: readonly [Iterable<string>, Iterable<string>],
): GateDifference[] {
  const before = new Set(sets[0]);
  const after = new Set(sets[1]);
  const missing = sortCodePoint([...before].filter((item) => !after.has(item)));
  const extra = sortCodePoint([...after].filter((item) => !before.has(item)));
  return missing.length === 0 && extra.length === 0 ? [] : [{ kind, key, detail: { missing, extra } }];
}

function securityText(model: EffectiveModel): Map<string, string> {
  return new Map(model.security.map((fact) => [fact.scope, fact.requirements.join(' | ')]));
}

function securityDifferences(sides: Sides): GateDifference[] {
  const before = securityText(sides.before);
  const after = securityText(sides.after);
  return sortCodePoint(new Set([...before.keys(), ...after.keys()])).flatMap((scope): GateDifference[] => {
    const b = before.get(scope) ?? null;
    const a = after.get(scope) ?? null;
    return b === a ? [] : [{ kind: 'security', key: scope, detail: { before: b, after: a } }];
  });
}

function touches(pointer: string, conflict: string): boolean {
  return `${pointer}/`.startsWith(`${conflict}/`) || conflict.startsWith(`${pointer}/`);
}

function pointersOf(differences: readonly GateDifference[], side: 'before' | 'after'): string[] {
  return differences.flatMap((difference) => {
    const location = difference[side];
    return location === undefined ? [] : [location.pointer];
  });
}

/** `$ref` siblings without a single-keyword intersection on a reported difference, named as their own kind. */
function conflictDifferences(sides: Sides, differences: readonly GateDifference[]): GateDifference[] {
  const sideConflicts = (side: 'before' | 'after'): GateDifference[] =>
    sides[side].refSiblingConflicts
      .filter((conflict) => pointersOf(differences, side).some((pointer) => touches(pointer, conflict.pointer)))
      .map((conflict) => ({
        kind: 'ref-sibling-conflict',
        key: conflict.keyword,
        [side]: located(conflict.pointer, side === 'before' ? sides.beforeOrigins : sides.afterOrigins),
      }));
  return [...sideConflicts('before'), ...sideConflicts('after')];
}

function plannedDifferences(problems: readonly PlannedProblem[]): GateDifference[] {
  return problems.map(({ change, problem }) => ({
    kind: 'planned-change',
    key: change.type,
    detail: { problem, change: canonicalJson(change) },
  }));
}

function factText(fact: DiscriminatorFact): string {
  return canonicalJson({ owner: fact.owner, propertyName: fact.propertyName, values: { ...fact.values } });
}

function compare(sides: Sides, facts: NameFacts): GateDifference[] {
  const differences = [
    ...keyed(sides, 'operation', [sides.before.operations, sides.after.operations]),
    ...pair(sides, { kind: 'root', key: 'root' }, [sides.before.root, sides.after.root]),
    ...keyed(sides, 'scheme', [sides.before.schemes, sides.after.schemes]).filter(
      (difference) => difference.detail === undefined,
    ),
    ...unusedDifferences(sides, facts.removed),
    ...setDifference('names', 'schemas', [facts.schemas, sides.after.names.schemas]),
    ...setDifference('names', 'securitySchemes', [facts.schemes, sides.after.names.securitySchemes]),
    ...setDifference('discriminator', 'discriminators', [
      sides.before.discriminators.map(factText),
      sides.after.discriminators.map(factText),
    ]),
    ...securityDifferences(sides),
  ];
  return [...differences, ...conflictDifferences(sides, differences)];
}

/** Runs the equality gate. */
export function equalityGate(input: GateInput): GateResult {
  const planned = input.planned ?? [];
  const refused: PlannedProblem[] =
    input.mode === 'preserve' ? planned.map((change) => ({ change, problem: 'not-allowed' })) : [];
  const allowed = input.mode === 'preserve' ? [] : planned;
  const applied = applyToDocument(input.before, allowed);
  const before = buildModel(applied.doc);
  const after = buildModel(input.after);
  const facts: NameFacts = {
    schemas: new Set(before.names.schemas),
    schemes: new Set(before.names.securitySchemes),
    removed: new Set(),
  };
  const factProblems = applyToFacts(facts, allowed);
  const sides: Sides = {
    before,
    after,
    docs: { before: applied.doc, after: input.after },
    beforeOrigins: input.beforeOrigins,
    afterOrigins: input.afterOrigins,
  };
  const differences = [
    ...plannedDifferences([...refused, ...applied.problems, ...factProblems]),
    ...compare(sides, facts),
  ];
  return { equal: differences.length === 0, mode: input.mode, differences, applied: allowed };
}
