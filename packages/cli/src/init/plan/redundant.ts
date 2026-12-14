import { isSchemaContext, object, type Context } from '../../oas/index.ts';
import { deepEqual, getArray, getObject, isJsonObject, objectFromEntries, type JsonObject } from '../../util/index.ts';
import { ANNOTATIONS } from '../convert/schema30.ts';
import type { EndpointContent } from './graph.ts';
import { componentName, refOf } from './refs.ts';
import { SCHEMA, transformObject } from './walk.ts';

const SCOPED = ['unevaluatedProperties', 'unevaluatedItems', 'prefixItems', 'contains'];

/** Both schemas already evaluate the same property names and item positions. */
function implied(target: JsonObject, constraints: JsonObject, schemas: JsonObject): boolean {
  if (SCOPED.some((key) => Object.hasOwn(target, key) || Object.hasOwn(constraints, key))) return false;
  return Object.entries(constraints).every(([key, value]) => {
    if (key === 'type') return impliedType(target, value, schemas);
    if (key === 'required') return containsRequired(target, constraints);
    return impliesChildren(key, target[key], value, schemas);
  });
}

function component(node: JsonObject, schemas: JsonObject): JsonObject | undefined {
  const ref = refOf(node);
  const name = ref === undefined ? undefined : componentName(ref);
  return name === undefined ? undefined : getObject(schemas, name);
}

function impliedType(target: JsonObject, type: JsonObject[string], schemas: JsonObject): boolean {
  const referred = component(target, schemas);
  return deepEqual(target['type'] ?? null, type) || deepEqual(referred?.['type'] ?? null, type);
}

function impliesChildren(
  key: string,
  own: JsonObject[string] | undefined,
  value: JsonObject[string],
  schemas: JsonObject,
): boolean {
  if (!isJsonObject(own) || !isJsonObject(value)) return false;
  if (key === 'items') return deepEqual(own, value) || implied(own, value, schemas);
  return key === 'properties' && containsProperties(own, value, schemas);
}

function annotation(key: string): boolean {
  return key === '$ref' || ANNOTATIONS.has(key) || key.startsWith('x-');
}

function containsRequired(target: JsonObject, constraints: JsonObject): boolean {
  const required = getArray(constraints, 'required');
  const own = new Set(getArray(target, 'required'));
  return required !== undefined && required.every((name) => own.has(name));
}

function containsProperties(target: JsonObject, constraints: JsonObject, schemas: JsonObject): boolean {
  return Object.entries(constraints).every(([key, value]) => {
    const own = getObject(target, key);
    return own !== undefined && isJsonObject(value) && (deepEqual(own, value) || implied(own, value, schemas));
  });
}

function reduce(node: JsonObject, schemas: JsonObject): JsonObject {
  const target = component(node, schemas);
  if (target === undefined || !Object.hasOwn(node, 'properties')) return node;
  const entries = Object.entries(node);
  const constraints = objectFromEntries(entries.filter(([key]) => !annotation(key)));
  return implied(target, constraints, schemas) ? objectFromEntries(entries.filter(([key]) => annotation(key))) : node;
}

/** Remove repeated local requirements that the referenced component already asserts. */
export function removeRedundantSiblings<T extends EndpointContent>(schemas: JsonObject, endpoints: readonly T[]) {
  const rewrite = (value: JsonObject, context: Context) =>
    transformObject(value, context, (node, kind) => (isSchemaContext(kind) ? reduce(node, schemas) : node));
  return {
    schemas: objectFromEntries(
      Object.entries(schemas).map(([name, value]) => [name, isJsonObject(value) ? rewrite(value, SCHEMA) : value]),
    ),
    endpoints: endpoints.map((endpoint) => ({ ...endpoint, content: rewrite(endpoint.content, object('Operation')) })),
  };
}
