/**
 * Placement of component schemas by mode, a fixpoint over the schema graph:
 *
 * - unreached schemas are public models (`schemas/<Name>.yaml`);
 * - enums and simple types (never a body root) go to `types/` (`--local-types`: inline when one endpoint reaches them);
 * - a schema reached only through error responses is an error model (`schemas/errors/`); in isolated mode one that
 *   references anything but error models and types is demoted to copies, repeatedly;
 * - recursive schemas, discriminator mapping targets and schemas referenced with siblings that cannot be merged into
 *   an inline copy are files: shared `schemas/<Name>.yaml`, or one `schemas/<Op><Name>.yaml` per endpoint in isolated mode;
 * - business schemas: isolated mode copies them inline; shared mode keeps a file for two or more users and inlines a
 *   schema with one user, counting users after inlining until no placement changes.
 */
import type { SharingMode } from '../../layout/index.ts';
import { getOr, isJsonObject, sortCodePoint, type Json, type JsonObject } from '../../util/index.ts';
import type { SchemaGraph } from './graph.ts';
import { isEnumShape, isSimpleShape } from './shapes.ts';

export type PlacementKind = 'type' | 'error' | 'public' | 'shared' | 'per-endpoint' | 'inline';

export interface PlacementRecord {
  readonly component: string;
  readonly kind: PlacementKind;
  /** Endpoints (operation ids) that reach the component */
  readonly reach: readonly string[];
  /** Files that use it after inlining (shared mode), or the reaching endpoints (isolated mode) */
  readonly users: readonly string[];
  readonly reason: string;
}

export interface PlacementInput {
  readonly graph: SchemaGraph;
  readonly schemas: JsonObject;
  readonly mode: SharingMode;
  readonly localTypes: boolean;
  /** Schemas referenced with siblings that cannot be merged into an inline copy */
  readonly forced: ReadonlySet<string>;
}

export interface PlacementPlan {
  readonly kinds: ReadonlyMap<string, PlacementKind>;
  readonly records: readonly PlacementRecord[];
  /** Iterations of the fixpoint */
  readonly iterations: number;
}

interface Decision {
  kind: PlacementKind;
  reason: string;
}

const FILE_KINDS: ReadonlySet<PlacementKind> = new Set(['error', 'public', 'shared', 'per-endpoint']);

function needsFile(input: PlacementInput, name: string): string | undefined {
  if (input.graph.recursive.has(name)) return 'recursive';
  if (input.graph.mappingTargets.has(name)) return 'discriminator mapping target';
  return input.forced.has(name) ? 'reference siblings' : undefined;
}

function businessDecision(input: PlacementInput, name: string, why?: string): Decision {
  const file = needsFile(input, name);
  if (input.mode === 'shared') return { kind: 'shared', reason: file ?? why ?? 'two or more users' };
  if (file !== undefined) return { kind: 'per-endpoint', reason: file };
  return { kind: 'inline', reason: why ?? 'copied into every reaching endpoint' };
}

function bodyRoot(input: PlacementInput, name: string): boolean {
  return [...input.graph.uses.values()].some((list) => list.some((use) => use.component === name && use.root));
}

function typeDecision(input: PlacementInput, name: string, value: Json): Decision | undefined {
  const local = input.localTypes && getOr(input.graph.reach, name, new Set()).size === 1;
  if (isEnumShape(value)) return local ? businessDecision(input, name, 'local type') : { kind: 'type', reason: 'enum' };
  if (!isSimpleShape(value)) return undefined;
  if (bodyRoot(input, name)) return businessDecision(input, name, 'simple type used as a body root');
  return local ? businessDecision(input, name, 'local type') : { kind: 'type', reason: 'simple type' };
}

function initialDecision(input: PlacementInput, name: string, value: Json): Decision {
  if (getOr(input.graph.reach, name, new Set()).size === 0) return { kind: 'public', reason: 'unreached' };
  const type = typeDecision(input, name, value);
  if (type !== undefined) return type;
  const classes = getOr(input.graph.classes, name, new Set());
  if ([...classes].every((use) => use === 'error')) return { kind: 'error', reason: 'error responses only' };
  return businessDecision(input, name);
}

/** Isolated mode: error models that reference anything but error models and types become copies, repeatedly. */
function demote(input: PlacementInput, decisions: Map<string, Decision>): number {
  let iterations = 0;
  for (let changed = input.mode === 'isolated'; changed; iterations++) {
    changed = false;
    for (const [name, decision] of decisions) {
      if (decision.kind !== 'error') continue;
      const member = getOr(input.graph.edges, name, []).find((target) => {
        const kind = decisions.get(target)?.kind;
        return kind !== 'error' && kind !== 'type';
      });
      if (member === undefined) continue;
      decisions.set(name, businessDecision(input, name, `demoted, references ${member}`));
      changed = true;
    }
  }
  return iterations;
}

interface UserCount {
  readonly users: Map<string, Set<string>>;
}

function directRefs(input: PlacementInput, file: string, endpoint: boolean): readonly string[] {
  if (endpoint) return getOr(input.graph.uses, file, []).map((use) => use.component);
  return getOr(input.graph.edges, file, []);
}

function countFrom(
  input: PlacementInput,
  decisions: ReadonlyMap<string, Decision>,
  origin: { file: string; endpoint: boolean },
  count: UserCount,
): void {
  const seen = new Set<string>();
  const stack = [...directRefs(input, origin.file, origin.endpoint)];
  for (let name = stack.pop(); name !== undefined; name = stack.pop()) {
    if (seen.has(name)) continue;
    seen.add(name);
    count.users.set(name, getOr(count.users, name, new Set<string>()).add(origin.file));
    if (decisions.get(name)?.kind === 'inline') stack.push(...getOr(input.graph.edges, name, []));
  }
}

/** Users of every schema after inlining: the endpoint and model files whose content references it. */
export function countUsers(input: PlacementInput, decisions: ReadonlyMap<string, Decision>): Map<string, Set<string>> {
  const count: UserCount = { users: new Map() };
  for (const operationId of input.graph.uses.keys())
    countFrom(input, decisions, { file: operationId, endpoint: true }, count);
  for (const [name, decision] of decisions)
    if (FILE_KINDS.has(decision.kind)) countFrom(input, decisions, { file: name, endpoint: false }, count);
  return count.users;
}

/** Shared mode: a business schema with fewer than two users is inlined, until nothing changes. */
function placedUsers(input: PlacementInput, name: string, users: Map<string, Set<string>>): number {
  const schema = input.schemas[name];
  const operations = getOr(input.graph.reach, name, new Set<string>()).size;
  if (isJsonObject(schema) && typeof schema['$ref'] === 'string' && Object.keys(schema).length > 1) return operations;
  return Math.min(operations, getOr(users, name, new Set<string>()).size);
}

function settleUsers(
  input: PlacementInput,
  decisions: Map<string, Decision>,
): { users: Map<string, Set<string>>; iterations: number } {
  let users = countUsers(input, decisions);
  let iterations = 0;
  for (let changed = input.mode === 'shared'; changed; iterations++) {
    changed = false;
    for (const [name, decision] of decisions) {
      if (decision.kind !== 'shared' || needsFile(input, name) !== undefined || placedUsers(input, name, users) >= 2)
        continue;
      decisions.set(name, { kind: 'inline', reason: 'one user' });
      changed = true;
    }
    users = countUsers(input, decisions);
  }
  return { users, iterations };
}

/** Places every component schema. */
export function placeSchemas(input: PlacementInput): PlacementPlan {
  const entries = sortCodePoint(Object.entries(input.schemas), ([name]) => name);
  const decisions = new Map(entries.map(([name, value]) => [name, initialDecision(input, name, value)]));
  const demotions = demote(input, decisions);
  const settled = settleUsers(input, decisions);
  const records = [...decisions].map(([name, decision]): PlacementRecord => {
    const reach = sortCodePoint(getOr(input.graph.reach, name, new Set<string>()));
    const users = input.mode === 'shared' ? sortCodePoint(getOr(settled.users, name, new Set<string>())) : reach;
    return { component: name, kind: decision.kind, reach, users, reason: decision.reason };
  });
  return {
    kinds: new Map(records.map((record) => [record.component, record.kind])),
    records,
    iterations: demotions + settled.iterations,
  };
}
