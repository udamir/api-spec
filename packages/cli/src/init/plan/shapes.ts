/**
 * Shapes of placement rules 2 and 3 (AD §8.4): an enum is one scalar type with `enum` (or `oneOf` of `const`) and
 * annotations only; a simple type is one scalar type with its validation keywords, without `enum`, structure,
 * composition or `$ref`. Both go to `types/`.
 */
import {
  getArray,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  type Json,
  type JsonObject,
} from '../../util/index.ts';

const SCALARS = new Set(['string', 'number', 'integer', 'boolean']);
const ANNOTATIONS = new Set([
  'title',
  'description',
  'deprecated',
  'readOnly',
  'writeOnly',
  'examples',
  'default',
  '$comment',
  'externalDocs',
]);
const SCALAR_VALIDATION = new Set([
  'format',
  'minLength',
  'maxLength',
  'pattern',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'contentMediaType',
  'contentEncoding',
  'const',
]);

/** One scalar type, optionally with `null` (`string`, `[string, "null"]`), or no type at all when `allowMissing`. */
function scalarType(type: Json | undefined, allowMissing: boolean): boolean {
  if (type === undefined) return allowMissing;
  if (isString(type)) return SCALARS.has(type);
  if (!isJsonArray(type)) return false;
  const named = type.filter((item) => item !== 'null');
  return named.length === 1 && type.length <= 2 && isString(named[0]) && SCALARS.has(named[0]);
}

function onlyKeys(node: JsonObject, allowed: (key: string) => boolean): boolean {
  return Object.keys(node).every((key) => allowed(key) || key.startsWith('x-'));
}

function constMember(member: Json): boolean {
  return (
    isJsonObject(member) &&
    getProp(member, 'const') !== undefined &&
    onlyKeys(member, (key) => key === 'const' || ANNOTATIONS.has(key))
  );
}

function enumKey(key: string): boolean {
  return key === 'type' || key === 'enum' || key === 'oneOf' || ANNOTATIONS.has(key);
}

function scalarList(list: readonly Json[]): boolean {
  return list.every((item) => !isJsonObject(item) && !isJsonArray(item));
}

/** The values of an enum shape: `enum` alone, or `oneOf` of `const` members alone. */
function enumerated(value: JsonObject): boolean {
  const list = getArray(value, 'enum');
  const oneOf = getArray(value, 'oneOf');
  if (list !== undefined) return oneOf === undefined && scalarList(list);
  return oneOf !== undefined && oneOf.length > 0 && oneOf.every(constMember);
}

/** An enum: `enum` of scalars, or a non-empty `oneOf` of `const` members, with one scalar type and annotations only. */
export function isEnumShape(value: Json): boolean {
  if (!isJsonObject(value) || !scalarType(getProp(value, 'type'), true)) return false;
  return enumerated(value) && onlyKeys(value, enumKey);
}

/** A simple type: one scalar type with its validation keywords and annotations. */
export function isSimpleShape(value: Json): boolean {
  if (!isJsonObject(value) || !scalarType(getProp(value, 'type'), false)) return false;
  return onlyKeys(value, (key) => key === 'type' || SCALAR_VALIDATION.has(key) || ANNOTATIONS.has(key));
}
