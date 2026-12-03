/**
 * The Schema Object rules of the 3.0 → 3.1 conversion (AD §8.2, C30-02 to C30-09, C30-11, C30-12). Pure functions on
 * one schema node whose subschemas are already converted; the caller records each applied rule as a typed planned
 * change at the node's input pointer.
 */
import { getProp, isJsonArray, objectFromEntries, type Json, type JsonObject } from '../../util/index.ts';

/** Where a schema sits: a request or response body (or a component schema) converts binary and byte formats. */
export interface SchemaEnv {
  readonly body: boolean;
  /** Media type of the body or of the multipart part (from the encoding) */
  readonly media: string;
}

export interface SchemaConversion {
  readonly value: Json;
  /** Rules applied to this node (`C30-02`, …) */
  readonly rules: readonly string[];
  /** Validation keywords next to `$ref` (C30-12), annotation keywords next to `$ref` (C30-11) */
  readonly validationSiblings: readonly string[];
  readonly annotationSiblings: readonly string[];
}

export const ANNOTATIONS: ReadonlySet<string> = new Set([
  'title',
  'description',
  'deprecated',
  'readOnly',
  'writeOnly',
  'examples',
  'example',
  'default',
  '$comment',
  'externalDocs',
  'xml',
]);

const COMPOSITION = ['$ref', 'allOf', 'oneOf', 'anyOf'];
const BOUNDS: readonly (readonly [string, string, string])[] = [
  ['exclusiveMinimum', 'minimum', 'C30-06'],
  ['exclusiveMaximum', 'maximum', 'C30-06'],
];

type Entries = [string, Json][];

function without(entries: Entries, key: string): Entries {
  return entries.filter(([name]) => name !== key);
}

function set(entries: Entries, key: string, value: Json): Entries {
  return entries.some(([name]) => name === key)
    ? entries.map(([name, item]): [string, Json] => [name, name === key ? value : item])
    : [...entries, [key, value]];
}

function applied(rules: string[], rule: string, entries: Entries): Entries {
  rules.push(rule);
  return entries;
}

function typeArray(type: Json): Json[] {
  const list = isJsonArray(type) ? [...type] : [type];
  return list.includes('null') ? list : [...list, 'null'];
}

function nullable(entries: Entries, rules: string[]): Entries {
  const node = objectFromEntries(entries);
  const flag = getProp(node, 'nullable');
  if (flag === undefined) return entries;
  const rest = without(entries, 'nullable');
  const type = getProp(node, 'type');
  const list = getProp(node, 'enum');
  if (flag !== true) return applied(rules, 'C30-05', rest);
  if (isJsonArray(list)) {
    rules.push('C30-03');
    const withType = type === undefined ? rest : set(rest, 'type', typeArray(type));
    return set(withType, 'enum', list.includes(null) ? list : [...list, null]);
  }
  if (type !== undefined) return applied(rules, 'C30-02', set(rest, 'type', typeArray(type)));
  if (COMPOSITION.some((key) => getProp(node, key) !== undefined)) {
    rules.push('C30-04');
    return [['anyOf', [objectFromEntries(rest), { type: 'null' }]]];
  }
  return applied(rules, 'C30-05', rest);
}

function bounds(entries: Entries, rules: string[]): Entries {
  let out = entries;
  for (const [exclusive, bound, rule] of BOUNDS) {
    const node = objectFromEntries(out);
    const flag = getProp(node, exclusive);
    if (typeof flag !== 'boolean') continue;
    rules.push(rule);
    const limit = getProp(node, bound);
    out = flag && limit !== undefined ? set(without(out, bound), exclusive, limit) : without(out, exclusive);
  }
  return out;
}

function example(entries: Entries, rules: string[]): Entries {
  const node = objectFromEntries(entries);
  const value = getProp(node, 'example');
  if (value === undefined || getProp(node, 'examples') !== undefined) return entries;
  rules.push('C30-07');
  return set(without(entries, 'example'), 'examples', [value]);
}

function formats(entries: Entries, env: SchemaEnv, rules: string[]): Entries {
  const node = objectFromEntries(entries);
  const format = getProp(node, 'format');
  const type = getProp(node, 'type');
  if (!env.body || (type !== undefined && type !== 'string')) return entries;
  if (format === 'binary')
    return applied(rules, 'C30-08', set(without(entries, 'format'), 'contentMediaType', env.media));
  if (format === 'byte') return applied(rules, 'C30-09', set(without(entries, 'format'), 'contentEncoding', 'base64'));
  return entries;
}

function siblings(entries: Entries, keep: boolean): { entries: Entries; validation: string[]; annotation: string[] } {
  if (!entries.some(([key]) => key === '$ref')) return { entries, validation: [], annotation: [] };
  const others = entries.map(([key]) => key).filter((key) => key !== '$ref' && key !== 'nullable');
  const validation = others.filter((key) => !ANNOTATIONS.has(key) && !key.startsWith('x-'));
  const annotation = others.filter((key) => ANNOTATIONS.has(key));
  const kept = keep ? entries : entries.filter(([key]) => !validation.includes(key));
  return { entries: kept, validation, annotation };
}

/** Converts one Schema Object node (its subschemas already converted). */
export function convertSchema(node: JsonObject, env: SchemaEnv, keepSiblings: boolean): SchemaConversion {
  const rules: string[] = [];
  const split = siblings(Object.entries(node), keepSiblings);
  if (split.validation.length > 0 && !keepSiblings) rules.push('C30-12');
  const converted = nullable(example(formats(bounds(split.entries, rules), env, rules), rules), rules);
  return {
    value: objectFromEntries(converted),
    rules,
    validationSiblings: split.validation,
    annotationSiblings: split.annotation,
  };
}
