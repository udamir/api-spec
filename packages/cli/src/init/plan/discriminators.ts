/**
 * Discriminators are made explicit before any rename (AD §8.4 last paragraph, §5.5 SC-011): every `oneOf`/`anyOf` member
 * that references a component schema and is not mapped yet gets a mapping entry under its original component name, and
 * bare-name mapping values become references. Wire values therefore stay the input's names whatever placement and
 * renames do later. Both edits leave the effective model unchanged (it derives the same implicit values).
 */
import { isSchemaContext } from '../../oas/index.ts';
import {
  getArray,
  getObject,
  getString,
  isString,
  objectFromEntries,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import { componentName, refOf, schemaRef } from './refs.ts';
import { ROOT, transformObject } from './walk.ts';

export interface ExplicitMapping {
  /** Pointer of the schema holding the discriminator */
  readonly pointer: string;
  /** Wire values added */
  readonly added: readonly string[];
}

function normalized(value: Json): Json {
  return isString(value) && !value.startsWith('#') && !value.includes('/') && !value.includes('.')
    ? schemaRef(value)
    : value;
}

function members(node: JsonObject): string[] {
  return [...(getArray(node, 'oneOf') ?? []), ...(getArray(node, 'anyOf') ?? [])].flatMap((member) => {
    const ref = refOf(member);
    const name = ref === undefined ? undefined : componentName(ref);
    return name === undefined ? [] : [name];
  });
}

function explicit(node: JsonObject, discriminator: JsonObject): { node: JsonObject; added: string[] } {
  const mapping = Object.entries(getObject(discriminator, 'mapping') ?? {}).map(([key, value]): [string, Json] => [
    key,
    normalized(value),
  ]);
  const targets = new Set(mapping.map(([, value]) => value));
  const keys = new Set(mapping.map(([key]) => key));
  const added = members(node).filter((name) => !targets.has(schemaRef(name)) && !keys.has(name));
  const unique = [...new Set(added)];
  const complete = [...mapping, ...unique.map((name): [string, Json] => [name, schemaRef(name)])];
  if (complete.length === 0) return { node, added: [] };
  return {
    node: { ...node, discriminator: { ...discriminator, mapping: objectFromEntries(complete) } },
    added: unique,
  };
}

/** The document with explicit discriminator mappings, and what was added where. */
export function explicitMappings(doc: JsonObject): {
  readonly doc: JsonObject;
  readonly mappings: readonly ExplicitMapping[];
} {
  const mappings: ExplicitMapping[] = [];
  const result = transformObject(doc, ROOT, (node, context, pointer) => {
    const discriminator = getObject(node, 'discriminator');
    if (
      !isSchemaContext(context) ||
      discriminator === undefined ||
      getString(discriminator, 'propertyName') === undefined
    )
      return node;
    const done = explicit(node, discriminator);
    if (done.added.length > 0) mappings.push({ pointer, added: done.added });
    return done.node;
  });
  return { doc: result, mappings };
}
