/**
 * Projection normalization (AD §5.3, §14.2 step 5). Siblings of `$ref` exist only in the tree:
 * - generator form: a projection `{ $ref, …siblings }` becomes `allOf: [{ $ref }, { …siblings }]`, composition kept;
 * - render form (after the merge): `false` properties are dropped, except in direct `oneOf`/`anyOf` branches where
 *   they tell the variants apart (the merge distributed the exclusions into the branches).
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
  if (site.branch || !isJsonObject(properties)) return schema;
  const excluded = new Set(Object.keys(properties).filter((name) => isExcluded(getProp(properties, name))));
  if (excluded.size === 0) return schema;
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

/** The render form's exclusions: `false` properties dropped outside `oneOf`/`anyOf` branches. */
export function dropExclusions(doc: JsonObject): JsonObject {
  return mapSchemas(doc, withoutExclusions);
}
