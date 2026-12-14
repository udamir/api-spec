/**
 * Projection normalization. Siblings of `$ref` exist only in the tree:
 * - generator form: a projection `{ $ref, …siblings }` becomes `allOf: [{ $ref }, { …siblings }]`, composition kept;
 * - render form (after the merge): a `false` property can be omitted from a closed object when the closure
 *   still forbids it. Open objects retain the assertion.
 */
import { getProp, isJsonArray, isJsonObject, objectFromEntries, type Json, type JsonObject } from '../util/index.ts';
import { mapSchemas, type SchemaSite } from './walk.ts';

/** `false`, or `{ not: {} }` / `{ not: true }`: the schema no value satisfies. */
export function isExcluded(value: Json | undefined): boolean {
  if (value === false) return true;
  if (!isJsonObject(value) || Object.keys(value).length !== 1) return false;
  const not = getProp(value, 'not');
  return not === true || (isJsonObject(not) && Object.keys(not).length === 0);
}

function wrapProjection(schema: JsonObject): Json {
  const ref = getProp(schema, '$ref');
  const siblings = Object.entries(schema).filter(([key]) => key !== '$ref');
  if (typeof ref !== 'string' || siblings.length === 0) return schema;
  return { allOf: [{ $ref: ref }, objectFromEntries(siblings)] };
}

/** The generator form: every `$ref` with siblings as `allOf: [{ $ref }, { siblings }]`. */
export function generatorForm(doc: JsonObject): JsonObject {
  return mapSchemas(doc, wrapProjection);
}

function withoutExclusions(schema: JsonObject, site: SchemaSite): Json {
  const properties = getProp(schema, 'properties');
  if (
    site.branch ||
    !isJsonObject(properties) ||
    getProp(schema, 'additionalProperties') !== false ||
    getProp(schema, 'patternProperties') !== undefined
  )
    return schema;
  const excluded = new Set(Object.keys(properties).filter((name) => isExcluded(getProp(properties, name))));
  const required = getProp(schema, 'required');
  if (
    excluded.size === 0 ||
    (isJsonArray(required) && required.some((name) => typeof name === 'string' && excluded.has(name)))
  )
    return schema;
  return withoutProperties(schema, excluded);
}

/** A schema without some properties, also removed from `required` (dropped when it becomes empty). */
export function withoutProperties(schema: JsonObject, names: ReadonlySet<string>): JsonObject {
  return objectFromEntries(
    Object.entries(schema).flatMap(([key, value]): [string, Json][] => {
      if (key === 'properties' && isJsonObject(value))
        return [[key, objectFromEntries(Object.entries(value).filter(([name]) => !names.has(name)))]];
      if (key !== 'required' || !isJsonArray(value)) return [[key, value]];
      const kept = value.filter((name) => typeof name !== 'string' || !names.has(name));
      return kept.length === 0 ? [] : [[key, kept]];
    }),
  );
}

/** Remove exclusions only where the same closed object still forbids those names. */
export function dropExclusions(doc: JsonObject): JsonObject {
  return mapSchemas(doc, withoutExclusions);
}
