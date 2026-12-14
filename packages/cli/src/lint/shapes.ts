/**
 * Shapes for comparing copies (IS-012, IS-015, RV-008): references normalized to repository paths, and for a
 * structural comparison annotations removed (descriptions, titles, examples, comments, extensions and markers).
 */
import {
  canonicalJson,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  objectFromEntries,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import { normalizeRefs, type RefAlias } from './nodes.ts';

/** Keywords that annotate a schema without changing what it accepts (annotations, `example`, `externalDocs`). */
export const ANNOTATIONS: ReadonlySet<string> = new Set([
  '$comment',
  'deprecated',
  'description',
  'example',
  'examples',
  'externalDocs',
  'readOnly',
  'title',
  'writeOnly',
]);

function isAnnotation(key: string): boolean {
  return ANNOTATIONS.has(key) || key.startsWith('x-');
}

function structure(value: Json): Json {
  if (isJsonArray(value)) return value.map(structure);
  if (!isJsonObject(value)) return value;
  return objectFromEntries(
    Object.entries(value).flatMap(([key, item]) => (isAnnotation(key) ? [] : [[key, structure(item)] as const])),
  );
}

/** The structural shape of a schema in a file: canonical JSON without annotations, references normalized. */
export function structuralShape(value: Json, file: string, alias?: RefAlias): string {
  return canonicalJson(structure(normalizeRefs(value, file, alias)));
}

/** The full shape of a node in a file without one marker key: canonical JSON, references normalized. */
export function fullShape(value: JsonObject, file: string, marker: string, alias?: RefAlias): string {
  const own = objectFromEntries(Object.entries(value).filter(([key]) => key !== marker));
  return canonicalJson(normalizeRefs(own, file, alias));
}

function assertions(key: string, value: Json): boolean {
  if (isAnnotation(key) || key === 'default' || key === 'xml') return false;
  if (key === 'items' && isJsonObject(value)) {
    return Object.entries(value).some(([keyword, child]) => assertions(keyword, child));
  }
  if (key === 'properties' && isJsonObject(value)) {
    return Object.values(value).some(
      (child) => !isJsonObject(child) || Object.entries(child).some(([keyword, member]) => assertions(keyword, member)),
    );
  }
  return true;
}

/** A schema reference with inline assertions, rather than a site that only carries annotations. */
export function isProjection(value: Json): boolean {
  if (!isJsonObject(value) || !isString(getProp(value, '$ref'))) return false;
  return Object.entries(value).some(([key, member]) => key !== '$ref' && assertions(key, member));
}
