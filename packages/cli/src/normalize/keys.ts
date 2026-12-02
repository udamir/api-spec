/**
 * Key and element comparators of the ordering planner (AD §5.7):
 * - fixed-field objects: aspec markers first (in `MARKERS` order), then the object's priority table, then other keys in
 *   code-point order, `x-` extensions last; in model files version keys (by version) come before `migrations`;
 * - named maps: code-point order; version maps: version order;
 * - sets: code-point order of canonical JSON, with `"null"` last in a `type` set.
 */
import { MARKERS, PRIORITY, isVersionKey, parseVersionKey, type ObjectType } from '../oas/index.ts';
import { canonicalJson, codePointCompare, type Json } from '../util/index.ts';

/** Version keys by major then minor, before any other key; other keys in code-point order. */
export function compareVersionKeys(a: string, b: string): number {
  const x = parseVersionKey(a);
  const y = parseVersionKey(b);
  if (x === undefined || y === undefined)
    return Number(x === undefined) - Number(y === undefined) || codePointCompare(a, b);
  return x[0] - y[0] || x[1] - y[1];
}

const MODEL_FILES: ReadonlySet<ObjectType> = new Set(['SchemaModel', 'ExampleModel']);

/** Rank groups: 0 markers, 1 version keys (model files), 2 fixed fields, 3 other keys, 4 extensions. */
function group(type: ObjectType, key: string): number {
  if (MARKERS.includes(key)) return 0;
  if (MODEL_FILES.has(type) && isVersionKey(key)) return 1;
  if (PRIORITY[type].includes(key) || (MODEL_FILES.has(type) && key === 'migrations')) return 2;
  return key.startsWith('x-') ? 4 : 3;
}

const WITHIN: Readonly<Record<number, (type: ObjectType, a: string, b: string) => number>> = {
  0: (_type, a, b) => MARKERS.indexOf(a) - MARKERS.indexOf(b),
  1: (_type, a, b) => compareVersionKeys(a, b),
  2: (type, a, b) => PRIORITY[type].indexOf(a) - PRIORITY[type].indexOf(b),
};

/** Order of two keys of a fixed-field object. */
export function compareObjectKeys(type: ObjectType, a: string, b: string): number {
  const ga = group(type, a);
  const gb = group(type, b);
  if (ga !== gb) return ga - gb;
  return WITHIN[ga]?.(type, a, b) ?? codePointCompare(a, b);
}

/** Order of two elements of a set; in a `type` set `"null"` sorts last. */
export function compareSetElements(a: Json, b: Json): number {
  const nullA = a === 'null';
  const nullB = b === 'null';
  if (nullA !== nullB) return nullA ? 1 : -1;
  return codePointCompare(canonicalJson(a), canonicalJson(b));
}
