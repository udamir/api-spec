/**
 * Context-aware traversal of OpenAPI values: a transform that visits every object node bottom-up with its context
 * (opaque positions such as example values and extensions are not entered), and the schema-reference rewrite built on
 * it (`$ref` and discriminator `mapping` values of Schema Objects).
 */
import { childContext, isSchemaContext, object, type Context } from '../../oas/index.ts';
import {
  childPointer,
  getObject,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  objectFromEntries,
  type Json,
  type JsonObject,
} from '../../util/index.ts';

export type Visit = (node: JsonObject, context: Context, pointer: string) => JsonObject;

export const ROOT = object('OpenAPI');
export const SCHEMA = object('Schema');

/** A new value with every object node replaced by `visit` (children first); opaque positions are kept. */
export function transform(value: Json, context: Context, visit: Visit, pointer = ''): Json {
  if (context.kind === 'opaque') return value;
  if (isJsonArray(value))
    return value.map((item, index) => transform(item, childContext(context, index, item), visit, childPointer(pointer, index)));
  return isJsonObject(value) ? transformObject(value, context, visit, pointer) : value;
}

/** `transform` of an object node (the root of a document). */
export function transformObject(value: JsonObject, context: Context, visit: Visit, pointer = ''): JsonObject {
  const children = objectFromEntries(
    Object.entries(value).map(([key, item]) => [key, transform(item, childContext(context, key, item), visit, childPointer(pointer, key))]),
  );
  return visit(children, context, pointer);
}

/** Calls `visit` for every Schema Object node (pre-order, opaque positions skipped). */
export function eachSchema(value: Json, context: Context, visit: (node: JsonObject, pointer: string) => void, pointer = ''): void {
  if (context.kind === 'opaque') return;
  if (isSchemaContext(context) && isJsonObject(value)) visit(value, pointer);
  if (!isJsonArray(value) && !isJsonObject(value)) return;
  for (const [key, item] of Object.entries(value)) {
    const segment = isJsonArray(value) ? Number(key) : key;
    eachSchema(item, childContext(context, segment, item), visit, childPointer(pointer, segment));
  }
}

/** The discriminator mapping values of a Schema Object node. */
export function mappingRefs(node: JsonObject): string[] {
  const discriminator = getObject(node, 'discriminator');
  const mapping = discriminator === undefined ? undefined : getObject(discriminator, 'mapping');
  return Object.values(mapping ?? {}).filter(isString);
}

/** Every string reference of a Schema Object node: its `$ref` and its discriminator mapping values. */
export function schemaNodeRefs(node: JsonObject): string[] {
  const ref = getProp(node, '$ref');
  return [...(isString(ref) ? [ref] : []), ...mappingRefs(node)];
}

function rewriteMapping(node: JsonObject, rewrite: (ref: string) => string): JsonObject {
  const discriminator = getObject(node, 'discriminator');
  const mapping = discriminator === undefined ? undefined : getObject(discriminator, 'mapping');
  if (discriminator === undefined || mapping === undefined) return node;
  const rewritten = objectFromEntries(Object.entries(mapping).map(([key, item]) => [key, isString(item) ? rewrite(item) : item]));
  return { ...node, discriminator: { ...discriminator, mapping: rewritten } };
}

/** One Schema Object node with its `$ref` and discriminator mapping values rewritten. */
export function rewriteNodeRefs(node: JsonObject, rewrite: (ref: string) => string): JsonObject {
  const ref = getProp(node, '$ref');
  const withRef = isString(ref) ? { ...node, $ref: rewrite(ref) } : node;
  return rewriteMapping(withRef, rewrite);
}

/** Rewrites every schema reference (`$ref`, discriminator mapping values) of a value. */
export function rewriteSchemaRefs(value: JsonObject, context: Context, rewrite: (ref: string) => string): JsonObject {
  return transformObject(value, context, (node, nodeContext) =>
    isSchemaContext(nodeContext) ? rewriteNodeRefs(node, rewrite) : node,
  );
}
