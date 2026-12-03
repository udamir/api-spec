/**
 * Schema positions of an OpenAPI document: a rebuilding walk that calls a visitor on every Schema Object (children
 * first) with its pointer, the data direction of its position (request or response; callbacks and webhooks swap them) and whether it
 * is a direct `oneOf`/`anyOf` branch; and helpers for component schema references.
 */
import { ROOT_CONTEXTS, childContext, isSchemaContext, object, type Context } from '../oas/index.ts';
import {
  childPointer,
  formatPointer,
  isJsonArray,
  isJsonObject,
  objectFromEntries,
  parsePointer,
  type Json,
  type JsonObject,
} from '../util/index.ts';

export type Direction = 'request' | 'response';

export interface SchemaSite {
  readonly pointer: string;
  /** Direction of the data at this position; `undefined` in components and other neutral places */
  readonly direction?: Direction;
  /** A direct member of `oneOf` or `anyOf` */
  readonly branch: boolean;
}

/** Rebuilds a schema (its children already visited); returning the value unchanged keeps it. */
export type SchemaVisitor = (schema: JsonObject, site: SchemaSite) => Json;

interface State {
  readonly pointer: string;
  readonly context: Context;
  readonly key: string | number;
  readonly direction?: Direction;
  readonly inverted: boolean;
  readonly branch: boolean;
}

const DIRECTIONS: Readonly<Record<string, Direction>> = {
  requestBody: 'request',
  parameters: 'request',
  responses: 'response',
};

const DIRECTED_OWNERS: ReadonlySet<string> = new Set(['Operation', 'PathItem']);

/**
 * Members whose operations swap the directions: callbacks and webhooks, whose requests the API provider writes and the
 * consumer reads (as compare's classifier sides them).
 */
const INVERTING: ReadonlySet<string> = new Set(['Operation.callbacks', 'OpenAPI.webhooks']);

function opposite(direction: Direction): Direction {
  return direction === 'request' ? 'response' : 'request';
}

function ownerOf(context: Context): string {
  return context.kind === 'object' ? context.type : '';
}

function directionOf(state: State, key: string | number): Direction | undefined {
  const owner = ownerOf(state.context);
  const base = DIRECTED_OWNERS.has(owner) && Object.hasOwn(DIRECTIONS, key) ? DIRECTIONS[key] : undefined;
  if (base === undefined) return state.direction;
  return state.inverted ? opposite(base) : base;
}

function childState(state: State, key: string | number, value: Json): State {
  const direction = directionOf(state, key);
  return {
    pointer: childPointer(state.pointer, key),
    context: childContext(state.context, key, value),
    key,
    inverted: state.inverted !== INVERTING.has(`${ownerOf(state.context)}.${key}`),
    branch: typeof key === 'number' && (state.key === 'oneOf' || state.key === 'anyOf'),
    ...(direction === undefined ? {} : { direction }),
  };
}

function walk(value: Json, state: State, visit: SchemaVisitor): Json {
  if (state.context.kind === 'opaque' || (!isJsonObject(value) && !isJsonArray(value))) return value;
  const rebuilt = isJsonArray(value)
    ? value.map((item, index) => walk(item, childState(state, index, item), visit))
    : objectFromEntries(
        Object.entries(value).map(([key, item]) => [key, walk(item, childState(state, key, item), visit)]),
      );
  if (!isSchemaContext(state.context) || !isJsonObject(rebuilt)) return rebuilt;
  return visit(rebuilt, {
    pointer: state.pointer,
    branch: state.branch,
    ...(state.direction === undefined ? {} : { direction: state.direction }),
  });
}

/** A new document with every Schema Object passed through `visit` (children first). */
export function mapSchemas(doc: JsonObject, visit: SchemaVisitor): JsonObject {
  const root: State = { pointer: '', context: ROOT_CONTEXTS.openapi, key: '', inverted: false, branch: false };
  const out = walk(doc, root, visit);
  /* v8 ignore next -- an object root stays an object */
  return isJsonObject(out) ? out : doc;
}

/** A schema with every Schema Object inside it (itself included) passed through `visit`, for data in `direction`. */
export function mapSchema(schema: Json, visit: SchemaVisitor, direction?: Direction): Json {
  const root: State = { pointer: '', context: object('Schema'), key: '', inverted: false, branch: false };
  return walk(schema, direction === undefined ? root : { ...root, direction }, visit);
}

const PREFIX = '#/components/schemas/';

/** The component name an internal reference names (`#/components/schemas/A%20B` → `A B`), or `undefined`. */
export function componentName(ref: Json | undefined): string | undefined {
  if (typeof ref !== 'string' || !ref.startsWith(PREFIX)) return undefined;
  let decoded: string;
  try {
    decoded = decodeURIComponent(ref.slice(1));
  } catch {
    return undefined;
  }
  const segments = parsePointer(decoded);
  return segments?.length === 3 ? segments[2] : undefined;
}

/** The internal reference to a schema component (URI-encoded fragment). */
export function componentReference(name: string): string {
  const pointer = formatPointer(['components', 'schemas', name]);
  return `#${pointer
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/')}`;
}

/** Every component name a value references through `$ref` or a discriminator `mapping` value, at any depth. */
export function referencedComponents(value: Json, into = new Set<string>(), mapping = false): Set<string> {
  const entries: readonly (readonly [string | number, Json])[] = isJsonArray(value)
    ? value.map((item, index) => [index, item] as const)
    : isJsonObject(value)
      ? Object.entries(value)
      : [];
  for (const [key, item] of entries) collectReference(into, key, item, mapping);
  return into;
}

function collectReference(into: Set<string>, key: string | number, item: Json, mapping: boolean): void {
  const name = mapping || key === '$ref' ? componentName(item) : undefined;
  if (name !== undefined) into.add(name);
  else referencedComponents(item, into, key === 'mapping');
}
