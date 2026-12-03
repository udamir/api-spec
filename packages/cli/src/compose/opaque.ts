/**
 * Opaque component references for the bounded merge (`bounded.ts`): every `#/components/schemas/<Name>` reference of a
 * Schema Object is rewritten to a reference allof-merge cannot resolve, so the library merges what a schema writes
 * itself and keeps a conjunction with a component as `allOf` (or a `$ref` with siblings) instead of expanding it along
 * every path. The bounded merge resolves those conjunctions once each and restores the references.
 */
import {
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  objectFromEntries,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import { componentName, mapSchemas } from './walk.ts';

const PREFIX = '#/x-aspec-opaque/';

/** The component name an opaque reference stands for, or `undefined`. */
export function opaqueName(ref: Json | undefined): string | undefined {
  return isString(ref) && ref.startsWith(PREFIX) ? decodeURIComponent(ref.slice(PREFIX.length)) : undefined;
}

/** Whether a value is a schema object holding an opaque `$ref`. */
export function isOpaqueRef(value: Json | undefined): value is JsonObject {
  return isJsonObject(value) && opaqueName(getProp(value, '$ref')) !== undefined;
}

export interface Opaque {
  readonly doc: JsonObject;
  /** The written reference by its opaque text */
  readonly refs: ReadonlyMap<string, string>;
}

function componentNames(doc: JsonObject): ReadonlySet<string> {
  const components = getProp(doc, 'components');
  const schemas = isJsonObject(components) ? getProp(components, 'schemas') : undefined;
  return new Set(isJsonObject(schemas) ? Object.keys(schemas) : []);
}

/**
 * The document with every Schema Object's reference to an existing component opaque, and the written references. A
 * reference to a missing component stays as written, so the library reports it (BD-003 `unresolved`).
 */
export function toOpaque(doc: JsonObject): Opaque {
  const refs = new Map<string, string>();
  const names = componentNames(doc);
  const out = mapSchemas(doc, (schema) => {
    const ref = getProp(schema, '$ref');
    if (!isString(ref)) return schema;
    const name = componentName(ref);
    if (name === undefined || !names.has(name)) return schema;
    const opaque = `${PREFIX}${encodeURIComponent(name)}`;
    if (!refs.has(opaque)) refs.set(opaque, ref);
    return objectFromEntries(Object.entries(schema).map(([key, value]) => [key, key === '$ref' ? opaque : value]));
  });
  return { doc: out, refs };
}

/** The value with every opaque reference written as it was. */
export function fromOpaque(value: Json, refs: ReadonlyMap<string, string>): Json {
  if (isJsonArray(value)) return value.map((item) => fromOpaque(item, refs));
  if (!isJsonObject(value)) return value;
  return objectFromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key === '$ref' && isString(item) ? (refs.get(item) ?? item) : fromOpaque(item, refs),
    ]),
  );
}
