/**
 * Example coverage of fields (AD §11.3 RV-011 `field-without-example`): which schema nodes of the assembled document an
 * example value reaches, and which added fields no covering example shows.
 *
 * An example covers a schema node when its value lies at that node: the media type, parameter or header `example` and
 * `examples/*\/value` at the position's `schema`, a schema's own `examples` items at the schema, and from there
 * recursively through internal references, `allOf`/`oneOf`/`anyOf` members, `properties` (for the members the value
 * has) and `items` (for every element). A field (a `properties` member written in a tree file) is shown by an example
 * when a value at a schema that holds the field has that member. A field no example covers needs none: only a field
 * whose object has examples, none of which shows it, is reported.
 */
import type { Assembled } from '../assemble/index.ts';
import { ROOT_CONTEXTS, isSchemaContext, walkContexts, type ContextNode } from '../oas/index.ts';
import {
  childPointer,
  getAtPointer,
  getObject,
  getProp,
  hasOwn,
  isJsonArray,
  isJsonObject,
  isString,
  parsePointer,
  type Json,
  type JsonObject,
} from '../util/index.ts';

/** A value an example puts at a schema node of the assembled document. */
export interface ExampleUse {
  /** Pointer of the schema node */
  readonly schema: string;
  /** The schema node (an object: values at a dangling reference or a boolean schema are not listed) */
  readonly node: JsonObject;
  /** Pointer of the value in the assembled document */
  readonly at: string;
  readonly value: Json;
}

/** A field as written in a tree file: the file and the file pointer of the `properties` member. */
export interface FieldAt {
  readonly file: string;
  readonly pointer: string;
}

export interface UncoveredField extends FieldAt {
  /** Assembled pointers of the example values that cover the field's object without showing it */
  readonly examples: readonly string[];
}

const HOLDERS: ReadonlySet<string> = new Set(['MediaType', 'Parameter', 'Header']);
const COMPOSITIONS = ['allOf', 'oneOf', 'anyOf'] as const;
/** Deepest schema walk of one example: deeper values are not followed (recursive schemas end long before). */
const MAX_DEPTH = 64;

/** A value an example puts at a schema node, before the node is looked up. */
type Placed = Omit<ExampleUse, 'node'>;

function holderUses(node: ContextNode): Placed[] {
  if (!isJsonObject(node.value)) return [];
  const schema = childPointer(node.pointer, 'schema');
  const example = getProp(node.value, 'example');
  const single = example === undefined ? [] : [{ schema, at: childPointer(node.pointer, 'example'), value: example }];
  const named = Object.entries(getObject(node.value, 'examples') ?? {}).flatMap(([name, entry]) => {
    const value = isJsonObject(entry) ? getProp(entry, 'value') : undefined;
    const at = childPointer(childPointer(childPointer(node.pointer, 'examples'), name), 'value');
    return value === undefined ? [] : [{ schema, at, value }];
  });
  return [...single, ...named];
}

function schemaUses(node: ContextNode): Placed[] {
  const examples = isJsonObject(node.value) ? getProp(node.value, 'examples') : undefined;
  if (!isJsonArray(examples)) return [];
  const list = childPointer(node.pointer, 'examples');
  return examples.map((value, index) => ({ schema: node.pointer, at: childPointer(list, index), value }));
}

function rootUses(node: ContextNode): Placed[] {
  if (isSchemaContext(node.context)) return schemaUses(node);
  return node.context.kind === 'object' && HOLDERS.has(node.context.type) ? holderUses(node) : [];
}

/** The internal reference target of a schema node, as a pointer (`undefined` for anything else). */
function referenced(schema: JsonObject): string | undefined {
  const ref = getProp(schema, '$ref');
  if (!isString(ref) || !ref.startsWith('#')) return undefined;
  try {
    const pointer = decodeURIComponent(ref.slice(1));
    return parsePointer(pointer) === undefined ? undefined : pointer;
  } catch {
    return undefined;
  }
}

/** The schema node at a pointer, `undefined` when there is none (a dangling reference, a boolean schema). */
function schemaAt(document: Json, pointer: string): JsonObject | undefined {
  const schema = getAtPointer(document, pointer);
  return isJsonObject(schema) ? schema : undefined;
}

function memberUses(schema: JsonObject, use: Placed): Placed[] {
  const target = referenced(schema);
  const through = target === undefined ? [] : [{ ...use, schema: target }];
  const members = COMPOSITIONS.flatMap((keyword) => {
    const list = getProp(schema, keyword);
    const base = childPointer(use.schema, keyword);
    return isJsonArray(list) ? list.map((_, index) => ({ ...use, schema: childPointer(base, index) })) : [];
  });
  return [...through, ...members];
}

function valueUses(schema: JsonObject, use: Placed): Placed[] {
  const { value } = use;
  const properties = getObject(schema, 'properties') ?? {};
  if (isJsonObject(value))
    return Object.entries(value)
      .filter(([key]) => hasOwn(properties, key))
      .map(([key, item]) => ({
        schema: childPointer(childPointer(use.schema, 'properties'), key),
        at: childPointer(use.at, key),
        value: item,
      }));
  const items = getProp(schema, 'items');
  if (!isJsonArray(value) || !isJsonObject(items)) return [];
  return value.map((item, index) => ({
    schema: childPointer(use.schema, 'items'),
    at: childPointer(use.at, index),
    value: item,
  }));
}

/** Every value examples put at schema nodes of a document (each node and value once). */
export function exampleUses(document: Json): ExampleUse[] {
  const out: ExampleUse[] = [];
  const seen = new Set<string>();
  let level = [...walkContexts(document, ROOT_CONTEXTS.openapi)].flatMap(rootUses);
  for (let depth = 0; depth < MAX_DEPTH && level.length > 0; depth += 1) {
    const next: Placed[] = [];
    for (const use of level) {
      const key = `${use.schema}\u0000${use.at}`;
      const node = seen.has(key) ? undefined : schemaAt(document, use.schema);
      seen.add(key);
      if (node === undefined) continue;
      out.push({ ...use, node });
      next.push(...memberUses(node, use), ...valueUses(node, use));
    }
    level = next;
  }
  return out;
}

/** A field's key; `''` (no field) for a pointer the origin index does not know. */
function fieldKey(field: FieldAt | undefined): string {
  return field === undefined ? '' : `${field.file}\u0000${field.pointer}`;
}

/** What coverage needs of an assembly: the document and the origin index. */
export type Located = Pick<Assembled, 'document' | 'origins'>;

interface Coverage {
  /** Field key -> assembled pointers of the example values at a schema that holds the field */
  readonly covering: Map<string, string[]>;
  /** Field keys some covering value shows */
  readonly shown: Set<string>;
}

/** Records, for the wanted fields a schema node holds, the example value at it and whether it shows the field. */
function record(assembled: Located, use: ExampleUse, input: { wanted: ReadonlySet<string>; coverage: Coverage }) {
  for (const name of Object.keys(getObject(use.node, 'properties') ?? {})) {
    const key = fieldKey(assembled.origins.lookup(childPointer(childPointer(use.schema, 'properties'), name)));
    if (!input.wanted.has(key)) continue;
    input.coverage.covering.set(key, [...(input.coverage.covering.get(key) ?? []), use.at]);
    if (isJsonObject(use.value) && hasOwn(use.value, name)) input.coverage.shown.add(key);
  }
}

/** The fields of `fields` whose object has examples, none of which shows the field. */
export function fieldsWithoutExample(assembled: Located, fields: readonly FieldAt[]): UncoveredField[] {
  const wanted = new Set(fields.map(fieldKey));
  const coverage: Coverage = { covering: new Map(), shown: new Set() };
  for (const use of exampleUses(assembled.document)) record(assembled, use, { wanted, coverage });
  return fields.flatMap((field) => {
    const examples = coverage.covering.get(fieldKey(field)) ?? [];
    return examples.length > 0 && !coverage.shown.has(fieldKey(field)) ? [{ ...field, examples }] : [];
  });
}
