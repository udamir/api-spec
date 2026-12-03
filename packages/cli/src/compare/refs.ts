/**
 * Internal references of an OpenAPI document for the effective model: fragment references (`#/components/schemas/A`,
 * URI-encoded), discriminator mapping values (a fragment or a bare component name), and the schema reference graph with
 * its strongly connected components (the reference cycles the model canonicalizes).
 */
import { stronglyConnected } from '../graph/index.ts';
import { childContext, isSchemaContext, object, type Context } from '../oas/index.ts';
import {
  containerEntries,
  formatPointer,
  getAtPointer,
  getOr,
  isJsonObject,
  isString,
  parsePointer,
  sortCodePoint,
  type Json,
} from '../util/index.ts';

const SCHEMA = object('Schema');
/** Schema members that hold no validation (references into them are still followed). */
export const NON_VALIDATING: ReadonlySet<string> = new Set(['$defs', 'definitions']);

/** The pointer a fragment reference names (`#/components/schemas/A%20B` → `/components/schemas/A B`). */
export function refId(ref: string): string | undefined {
  if (!ref.startsWith('#')) return undefined;
  let decoded: string;
  try {
    decoded = decodeURIComponent(ref.slice(1));
  } catch {
    return undefined;
  }
  const segments = parsePointer(decoded);
  return segments === undefined ? undefined : formatPointer(segments);
}

/** The pointer a discriminator mapping value names: a fragment, or a bare component name. */
export function mappingId(value: string): string | undefined {
  if (value.startsWith('#')) return refId(value);
  if (value.includes('/') || value.includes('.')) return undefined;
  return formatPointer(['components', 'schemas', value]);
}

function discriminatorIds(schema: Json): string[] {
  const mapping = getAtPointer(schema, '/discriminator/mapping');
  if (!isJsonObject(mapping)) return [];
  return Object.values(mapping).flatMap((value) => {
    const id = isString(value) ? mappingId(value) : undefined;
    return id === undefined ? [] : [id];
  });
}

function ownRefs(value: Json): string[] {
  const ref = getAtPointer(value, '/$ref');
  const id = isString(ref) ? refId(ref) : undefined;
  return [...(id === undefined ? [] : [id]), ...discriminatorIds(value)];
}

function enters(context: Context, key: string | number, next: Context): boolean {
  if (isSchemaContext(context) && typeof key === 'string' && NON_VALIDATING.has(key)) return false;
  return next.kind !== 'opaque' && !(next.kind === 'object' && next.type === 'Reference');
}

/** The schema references inside a value (not entering `$defs`, Reference Objects or opaque members). */
function collectRefs(value: Json, context: Context, into: Set<string>): void {
  if (isSchemaContext(context)) for (const id of ownRefs(value)) into.add(id);
  for (const [key, item] of containerEntries(value)) {
    const next = childContext(context, key, item);
    if (enters(context, key, next)) collectRefs(item, next, into);
  }
}

/** Every schema reference id of a document value in a context. */
export function schemaRefs(value: Json, context: Context): ReadonlySet<string> {
  const ids = new Set<string>();
  collectRefs(value, context, ids);
  return ids;
}

export interface SchemaGraph {
  /** Referenced ids in code-point order per id */
  readonly successors: ReadonlyMap<string, readonly string[]>;
  /** Component index of every id */
  readonly component: ReadonlyMap<string, number>;
  /** Members of every component, sorted */
  readonly components: readonly (readonly string[])[];
  /** Ids on a reference cycle (a component of two or more, or a self reference) */
  readonly cyclic: ReadonlySet<string>;
}

/** The schema reference graph reachable from `roots` in `doc`. */
export function schemaGraph(doc: Json, roots: Iterable<string>): SchemaGraph {
  const successors = new Map<string, readonly string[]>();
  const work = [...roots];
  for (let id = work.pop(); id !== undefined; id = work.pop()) {
    if (successors.has(id)) continue;
    const target = getAtPointer(doc, id);
    const next = target === undefined ? [] : sortCodePoint(schemaRefs(target, SCHEMA));
    successors.set(id, next);
    work.push(...next.filter((item) => !successors.has(item)));
  }
  const next = (id: string): readonly string[] => getOr(successors, id, []);
  const components = stronglyConnected(successors.keys(), next);
  const component = new Map<string, number>();
  const cyclic = new Set<string>();
  components.forEach((members, index) => {
    for (const member of members) component.set(member, index);
    if (members.length > 1 || members.some((member) => next(member).includes(member)))
      for (const member of members) cyclic.add(member);
  });
  return { successors, component, components, cyclic };
}
