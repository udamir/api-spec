/**
 * Discriminated unions in the render merge. allof-merge (`mergeCombinarySibling`) distributes every sibling of `oneOf` /
 * `anyOf` into the branches, which turns `$ref` branches into inline copies: the discriminator mapping then names
 * components the union no longer references (Redocly `no-illogical-composition-keywords`) and the union loses its own
 * description. A union with a discriminator whose branches are all references and whose other members are only
 * annotations (`description`, `title`, `deprecated`, examples, `externalDocs`, `$comment`, extensions) keeps them:
 * they are held out of the merge and put back where the union is afterwards.
 */
import {
  getAtPointer,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  objectFromEntries,
  parsePointer,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import { mapSchemas } from './walk.ts';

const UNION_KEYS: ReadonlySet<string> = new Set(['discriminator', 'oneOf', 'anyOf']);
const HELD_KEYS: ReadonlySet<string> = new Set([
  '$comment',
  'deprecated',
  'description',
  'example',
  'examples',
  'externalDocs',
  'title',
]);

function isHeldKey(key: string): boolean {
  return HELD_KEYS.has(key) || key.startsWith('x-');
}

function isReference(value: Json): boolean {
  return isJsonObject(value) && isString(getProp(value, '$ref'));
}

/** The annotations a discriminated union of references keeps, or `undefined` for any other schema. */
function heldPart(schema: JsonObject): JsonObject | undefined {
  const unions = [getProp(schema, 'oneOf'), getProp(schema, 'anyOf')].filter((value) => value !== undefined);
  const [branches] = unions;
  if (!isJsonObject(getProp(schema, 'discriminator')) || unions.length !== 1 || !isJsonArray(branches))
    return undefined;
  if (!branches.every(isReference)) return undefined;
  const others = Object.entries(schema).filter(([key]) => !UNION_KEYS.has(key));
  return others.length > 0 && others.every(([key]) => isHeldKey(key)) ? objectFromEntries(others) : undefined;
}

export interface HeldAnnotations {
  /** The document without the held annotations */
  readonly doc: JsonObject;
  /** Annotations by the pointer of their union */
  readonly held: ReadonlyMap<string, JsonObject>;
}

/** Takes the annotations of every discriminated union of references out of the document. */
export function holdUnionAnnotations(doc: JsonObject): HeldAnnotations {
  const held = new Map<string, JsonObject>();
  const out = mapSchemas(doc, (schema, site) => {
    const part = heldPart(schema);
    if (part === undefined) return schema;
    held.set(site.pointer, part);
    return objectFromEntries(Object.entries(schema).filter(([key]) => UNION_KEYS.has(key)));
  });
  return { doc: out, held };
}

function withNodeAt(value: Json, segments: readonly string[], replacement: JsonObject): Json {
  const [head, ...rest] = segments;
  if (head === undefined) return replacement;
  if (isJsonArray(value))
    return value.map((item, i) => (String(i) === head ? withNodeAt(item, rest, replacement) : item));
  /* v8 ignore next -- the pointer resolved in this document, so every node on it is an array or an object */
  if (!isJsonObject(value)) return value;
  return withMemberAt(value, segments, replacement);
}

function withMemberAt(value: JsonObject, [head, ...rest]: readonly string[], replacement: JsonObject): JsonObject {
  return objectFromEntries(
    Object.entries(value).map(([key, item]) => [key, key === head ? withNodeAt(item, rest, replacement) : item]),
  );
}

/**
 * The merged document with the held annotations back on their unions (first, as authored), or `undefined` when a union
 * is no longer at its pointer (the merge moved it, as when it was an `allOf` member): the caller then merges without
 * holding anything, so no annotation is ever lost.
 */
export function restoreUnionAnnotations(
  doc: JsonObject,
  held: ReadonlyMap<string, JsonObject>,
): JsonObject | undefined {
  let out = doc;
  for (const [pointer, part] of held) {
    const node = getAtPointer(out, pointer);
    if (!isJsonObject(node) || heldPart({ ...part, ...node }) === undefined) return undefined;
    /* v8 ignore next -- pointers of the schema walk are well-formed */
    const segments = parsePointer(pointer) ?? [];
    out = withMemberAt(out, segments, { ...part, ...node });
  }
  return out;
}
