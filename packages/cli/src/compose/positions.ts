/**
 * Position filtering of the render bundle (AD §5.2 rule 3, §14.2 step 5): `readOnly` properties are dropped from
 * request positions and `writeOnly` properties from response positions. A component schema with such properties (or
 * one that reaches such a component) used in both directions is split into `<Name>Request` and `<Name>Response`, and
 * every reference is rewritten to the variant of its direction; a component used in one direction is filtered in
 * place. Unused components stay as they are.
 */
import { getProp, isJsonArray, isJsonObject, objectFromEntries, type Json, type JsonObject } from '../util/index.ts';
import { withoutProperties } from './projection.ts';
import {
  componentName,
  componentReference,
  mapSchema,
  mapSchemas,
  referencedComponents,
  type Direction,
} from './walk.ts';

export interface Variants {
  readonly request: string;
  readonly response: string;
}

export interface PositionResult {
  readonly document: JsonObject;
  /** Components split by direction: the original name and its two variants */
  readonly splits: ReadonlyMap<string, Variants>;
}

const FLAG: Readonly<Record<Direction, string>> = { request: 'readOnly', response: 'writeOnly' };
const DIRECTIONS: readonly Direction[] = ['request', 'response'];

function schemasOf(doc: JsonObject): JsonObject {
  const components = getProp(doc, 'components');
  const schemas = isJsonObject(components) ? getProp(components, 'schemas') : undefined;
  return isJsonObject(schemas) ? schemas : {};
}

/**
 * Whether a property schema sets `flag` to `true`: itself, in an `allOf` part or in the component its `$ref` names (at
 * any depth), as compare's classifier reads it. A reference cycle is followed once.
 */
function carries(value: Json, flag: string, at: { readonly schemas: JsonObject; readonly seen: Set<string> }): boolean {
  if (!isJsonObject(value)) return false;
  if (getProp(value, flag) === true) return true;
  const parts = getProp(value, 'allOf');
  if (isJsonArray(parts) && parts.some((part) => carries(part, flag, at))) return true;
  const name = componentName(getProp(value, '$ref'));
  if (name === undefined || at.seen.has(name)) return false;
  at.seen.add(name);
  return carries(getProp(at.schemas, name) ?? null, flag, at);
}

function flagged(schema: JsonObject, flag: string, schemas: JsonObject): Set<string> {
  const properties = getProp(schema, 'properties');
  if (!isJsonObject(properties)) return new Set();
  return new Set(
    Object.entries(properties)
      .filter(([, value]) => carries(value, flag, { schemas, seen: new Set() }))
      .map(([name]) => name),
  );
}

/** Whether a schema holds a `readOnly` or `writeOnly` property anywhere inline. */
function positional(schema: Json, schemas: JsonObject): boolean {
  let found = false;
  mapSchema(schema, (node) => {
    found ||= DIRECTIONS.some((direction) => flagged(node, FLAG[direction], schemas).size > 0);
    return node;
  });
  return found;
}

/** Directions each component is used in: from the operations, then through references between components. */
function usage(doc: JsonObject, schemas: JsonObject): Map<string, Set<Direction>> {
  const used = new Map<string, Set<Direction>>();
  const work: [string, Direction][] = [];
  const add = (name: string, direction: Direction): void => {
    const set = used.get(name) ?? new Set<Direction>();
    if (set.has(direction)) return;
    set.add(direction);
    used.set(name, set);
    work.push([name, direction]);
  };
  mapSchemas(doc, (node, site) => {
    if (site.direction !== undefined)
      for (const name of referencedComponents(ownReferences(node))) add(name, site.direction);
    return node;
  });
  for (let item = work.pop(); item !== undefined; item = work.pop()) {
    const [name, direction] = item;
    for (const target of referencedComponents(getProp(schemas, name) ?? null)) add(target, direction);
  }
  return used;
}

/** A schema's own `$ref` and discriminator mapping (its subschemas are visited on their own). */
function ownReferences(node: JsonObject): JsonObject {
  const target = getProp(node, '$ref');
  const discriminator = getProp(node, 'discriminator');
  return {
    ...(target === undefined ? {} : { $ref: target }),
    ...(isJsonObject(discriminator) ? { discriminator } : {}),
  };
}

/** Components with positional properties and every component that reaches one. */
function sensitive(schemas: JsonObject): Set<string> {
  const entries = Object.entries(schemas);
  const out = new Set(entries.filter(([, schema]) => positional(schema, schemas)).map(([name]) => name));
  for (let grown = true; grown;) {
    grown = false;
    for (const [name, schema] of entries) {
      if (out.has(name) || ![...referencedComponents(schema)].some((ref) => out.has(ref))) continue;
      out.add(name);
      grown = true;
    }
  }
  return out;
}

function uniqueName(base: string, taken: Set<string>): string {
  let candidate = base;
  for (let n = 2; taken.has(candidate); n++) candidate = `${base}${n}`;
  taken.add(candidate);
  return candidate;
}

interface Plan {
  /** The component schemas the flags of referenced properties are read from */
  readonly schemas: JsonObject;
  readonly splits: Map<string, Variants>;
  /** Components filtered in place for their only direction */
  readonly single: Map<string, Direction>;
}

function plan(schemas: JsonObject, used: Map<string, Set<Direction>>): Plan {
  const taken = new Set(Object.keys(schemas));
  const splits = new Map<string, Variants>();
  const single = new Map<string, Direction>();
  for (const name of sensitive(schemas)) {
    const directions = [...(used.get(name) ?? [])];
    const [only] = directions;
    if (directions.length === 2)
      splits.set(name, {
        request: uniqueName(`${name}Request`, taken),
        response: uniqueName(`${name}Response`, taken),
      });
    else if (only !== undefined) single.set(name, only);
  }
  return { schemas, splits, single };
}

function rewrite(ref: Json, splits: ReadonlyMap<string, Variants>, direction: Direction): Json {
  const name = componentName(ref);
  const variants = name === undefined ? undefined : splits.get(name);
  return variants === undefined ? ref : componentReference(variants[direction]);
}

/** One schema node for a direction: its positional properties dropped and its references moved to variants. */
function forDirection(node: JsonObject, steps: Plan, direction: Direction): JsonObject {
  const { splits } = steps;
  const hidden = flagged(node, FLAG[direction], steps.schemas);
  const filtered = hidden.size === 0 ? node : withoutProperties(node, hidden);
  return objectFromEntries(
    Object.entries(filtered).map(([key, value]): [string, Json] => {
      if (key === '$ref') return [key, rewrite(value, splits, direction)];
      if (key !== 'discriminator' || !isJsonObject(value)) return [key, value];
      const mapping = getProp(value, 'mapping');
      if (!isJsonObject(mapping)) return [key, value];
      const mapped = objectFromEntries(Object.entries(mapping).map(([k, v]) => [k, rewrite(v, splits, direction)]));
      return [key, { ...value, mapping: mapped }];
    }),
  );
}

function componentEntries(schemas: JsonObject, steps: Plan): [string, Json][] {
  const visit = (direction: Direction) => (node: JsonObject) => forDirection(node, steps, direction);
  return Object.entries(schemas).flatMap(([name, schema]): [string, Json][] => {
    const variants = steps.splits.get(name);
    if (variants !== undefined)
      return DIRECTIONS.map((direction) => [variants[direction], mapSchema(schema, visit(direction), direction)]);
    const only = steps.single.get(name);
    return [[name, only === undefined ? schema : mapSchema(schema, visit(only), only)]];
  });
}

function withSchemas(doc: JsonObject, schemas: JsonObject): JsonObject {
  const components = getProp(doc, 'components');
  /* v8 ignore next -- called only for a document that has component schemas */
  if (!isJsonObject(components)) return doc;
  return { ...doc, components: { ...components, schemas } };
}

/** The render bundle's position filtering. */
export function filterByPosition(doc: JsonObject): PositionResult {
  const schemas = schemasOf(doc);
  const steps = plan(schemas, usage(doc, schemas));
  const operations = mapSchemas(doc, (node, site) =>
    site.direction === undefined || site.pointer.startsWith('/components/')
      ? node
      : forDirection(node, steps, site.direction),
  );
  const document =
    Object.keys(schemas).length === 0
      ? operations
      : withSchemas(operations, objectFromEntries(componentEntries(schemas, steps)));
  return { document, splits: steps.splits };
}
