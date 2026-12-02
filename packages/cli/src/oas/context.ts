/**
 * Context resolution: the context of every node of a file, from the root context of its file kind down, and the node
 * kind each context gives a value (for ordering and the three-way merge).
 */
import { childPointer, isJsonArray, isJsonObject, type Json, type JsonObject } from '../util/index.ts';
import {
  CHILDREN,
  DATA_KEYS,
  EXAMPLE_FIELDS,
  MODEL_CONTENT,
  OPAQUE,
  OPAQUE_MEMBERS,
  REFERABLE,
  SCALAR,
  TEXT,
  TEXT_KEYS,
  listOf,
  mapOf,
  object,
  type Context,
  type ObjectType,
} from './tables.ts';

/** Kinds of files whose content aspec orders and merges (AD §4.1). */
export type RootKind =
  | 'openapi'
  | 'endpoint'
  | 'schema-model'
  | 'example-model'
  | 'security-scheme'
  | 'endpoint-examples'
  | 'schema'
  | 'migration'
  | 'inventory'
  | 'manifest'
  | 'plain';

export const ROOT_CONTEXTS: Readonly<Record<RootKind, Context>> = {
  openapi: object('OpenAPI'),
  endpoint: object('Endpoint'),
  'schema-model': object('SchemaModel'),
  'example-model': object('ExampleModel'),
  'security-scheme': object('SecurityScheme'),
  'endpoint-examples': mapOf(mapOf(object('ExampleOrRecord'))),
  schema: object('Schema'),
  migration: object('Migration'),
  inventory: object('Inventory'),
  manifest: object('Manifest'),
  plain: OPAQUE,
};

/** How a node merges and orders. */
export type NodeKind =
  | 'object'
  | 'named-map'
  | 'ordered-map'
  | 'version-map'
  | 'keyed-array'
  | 'protected-sequence'
  | 'set'
  | 'text'
  | 'scalar'
  | 'opaque';

const VERSION_KEY = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** Whether a key is a version key (`v1.0`, `v2.13`). */
export function isVersionKey(key: string): boolean {
  return VERSION_KEY.test(key);
}

/** Major and minor of a version key, or `undefined`. */
export function parseVersionKey(key: string): readonly [number, number] | undefined {
  const match = VERSION_KEY.exec(key);
  return match === null ? undefined : [Number(match[1]), Number(match[2])];
}

function leafContext(type: ObjectType, key: string): Context {
  if (OPAQUE_MEMBERS.has(type) || DATA_KEYS.has(key) || key.startsWith('x-')) return OPAQUE;
  if (type === 'Link' && key === 'parameters') return OPAQUE;
  return TEXT_KEYS.has(key) ? TEXT : SCALAR;
}

function isExampleObject(value: JsonObject): boolean {
  return Object.keys(value).every((key) => EXAMPLE_FIELDS.has(key) || key.startsWith('x-'));
}

/** Refines a context by the value it holds: Reference Objects and example records. */
function refine(context: Context, value: Json): Context {
  if (context.kind !== 'object' || !isJsonObject(value)) return context;
  if (context.type === 'ExampleOrRecord') return isExampleObject(value) ? object('Example') : OPAQUE;
  const isReference = REFERABLE.has(context.type) && typeof value['$ref'] === 'string';
  return isReference ? object('Reference') : context;
}

function objectChild(type: ObjectType, key: string): Context {
  const content = MODEL_CONTENT[type];
  if (content !== undefined && isVersionKey(key)) return content;
  return ownChild(CHILDREN[type], key) ?? leafContext(type, key);
}

function ownChild(table: Readonly<Record<string, Context>>, key: string): Context | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/** Context of the child `key` (a member name or an index) of a node in `parent`, holding `value`. */
export function childContext(parent: Context, key: string | number, value: Json): Context {
  if (parent.kind === 'object') return refine(objectChild(parent.type, String(key)), value);
  if ('of' in parent) return refine(parent.of, value);
  return parent.kind === 'set' ? SCALAR : OPAQUE;
}

const OBJECT_NODE: Readonly<Record<Context['kind'], NodeKind>> = {
  object: 'object',
  map: 'named-map',
  ordered: 'ordered-map',
  versions: 'version-map',
  list: 'opaque',
  text: 'opaque',
  scalar: 'opaque',
  opaque: 'opaque',
  set: 'opaque',
  sequence: 'opaque',
};

const PARAMETERS = listOf(object('Parameter'));

function arrayKind(context: Context): NodeKind {
  if (context.kind === 'list') return sameContext(context, PARAMETERS) ? 'keyed-array' : 'protected-sequence';
  if (context.kind === 'set') return 'set';
  return context.kind === 'sequence' ? 'protected-sequence' : 'opaque';
}

/** The node kind of a value in a context. */
export function nodeKind(context: Context, value: Json): NodeKind {
  if (context.kind === 'opaque') return 'opaque';
  if (isJsonArray(value)) return arrayKind(context);
  if (isJsonObject(value)) return OBJECT_NODE[context.kind];
  return context.kind === 'text' && typeof value === 'string' ? 'text' : 'scalar';
}

/** Structural equality of contexts. */
export function sameContext(a: Context, b: Context): boolean {
  return contextName(a) === contextName(b);
}

/** Printable name: `Schema`, `map<Response>`, `list<Parameter>`, `scalar`. */
export function contextName(context: Context): string {
  if (context.kind === 'object') return context.type;
  return 'of' in context ? `${context.kind}<${contextName(context.of)}>` : context.kind;
}

/** Whether a position holds a Schema Object. */
export function isSchemaContext(context: Context): boolean {
  return context.kind === 'object' && context.type === 'Schema';
}

export interface ContextNode {
  readonly pointer: string;
  readonly context: Context;
  readonly kind: NodeKind;
  readonly value: Json;
}

function children(node: ContextNode): ContextNode[] {
  const { value, context } = node;
  if (node.kind === 'opaque' || (!isJsonArray(value) && !isJsonObject(value))) return [];
  return Object.entries(value).map(([key, child]) => {
    const segment = isJsonArray(value) ? Number(key) : key;
    const childCtx = childContext(context, segment, child);
    return {
      pointer: childPointer(node.pointer, segment),
      context: childCtx,
      kind: nodeKind(childCtx, child),
      value: child,
    };
  });
}

/** Every node of a value with its context, in document pre-order; opaque nodes are visited but not entered. */
export function* walkContexts(value: Json, root: Context): Generator<ContextNode> {
  const stack: ContextNode[] = [{ pointer: '', context: root, kind: nodeKind(root, value), value }];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    yield node;
    stack.push(...children(node).toReversed());
  }
}
