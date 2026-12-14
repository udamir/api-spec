/**
 * Differential of `documentValidator` (`@api-spec/jv`) against the Ajv setup it replaced (`test/support/ajvReference.ts`):
 * the same typed violations, in the same order, for every default and example of the fixture documents (neutral and
 * position-filtered) and for values generated from every schema of them (members kept, dropped, added or of another
 * type), including the schemas that do not compile.
 */
import { readFileSync } from 'node:fs';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import { filterByPosition } from '../../src/compose/index.ts';
import { documentValidator, type DocumentValidator } from '../../src/lint/validator.ts';
import { ROOT_CONTEXTS, isSchemaContext, walkContexts, type ContextNode } from '../../src/oas/index.ts';
import {
  childPointer,
  getAtPointer,
  getObject,
  getProp,
  isJsonArray,
  isJsonObject,
  type Json,
  type JsonObject,
} from '../../src/util/index.ts';
import { parseYaml } from '../../src/yaml/index.ts';
import { ajvDocumentValidator } from '../support/ajvReference.ts';
import { FIXTURES } from '../support/tree.ts';

const FILES = [
  'cbridge/cBridge-client.openapi.yaml',
  'init/features.yaml',
  'init/orders30.yaml',
  'init/multi/openapi.yaml',
  'orders/source.openapi.yaml',
  'shop/openapi.yaml',
];

interface Subject {
  readonly name: string;
  readonly document: JsonObject;
  readonly jv: DocumentValidator;
  readonly ajv: DocumentValidator;
}

function parsed(path: string): JsonObject {
  const result = parseYaml(readFileSync(`${FIXTURES}${path}`, 'utf8'));
  // the cBridge export has duplicate keys (not ok), the value is still the document
  if (!isJsonObject(result.value)) throw new Error(`${path} does not parse`);
  return result.value;
}

const SUBJECTS: readonly Subject[] = FILES.flatMap((file) => {
  const document = parsed(file);
  return [
    { name: file, document },
    { name: `${file} (positions)`, document: filterByPosition(document).document },
  ].map((subject) => ({
    ...subject,
    jv: documentValidator(subject.document),
    ajv: ajvDocumentValidator(subject.document),
  }));
});

/** Every value the values stage checks: schema `default` and `examples`, holder `example` and `examples/*\/value`. */
function valuesOf(node: ContextNode): { readonly schema: string; readonly value: Json }[] {
  if (!isJsonObject(node.value)) return [];
  if (isSchemaContext(node.context)) {
    const fallback = getProp(node.value, 'default');
    const examples = getProp(node.value, 'examples');
    return [...(fallback === undefined ? [] : [fallback]), ...(isJsonArray(examples) ? examples : [])].map((value) => ({
      schema: node.pointer,
      value,
    }));
  }
  if (getProp(node.value, 'schema') === undefined) return [];
  const schema = childPointer(node.pointer, 'schema');
  const example = getProp(node.value, 'example');
  const named = Object.values(getObject(node.value, 'examples') ?? {}).flatMap((entry) => {
    const value = isJsonObject(entry) ? getProp(entry, 'value') : undefined;
    return value === undefined ? [] : [value];
  });
  return [...(example === undefined ? [] : [example]), ...named].map((value) => ({ schema, value }));
}

function schemaPointers(document: JsonObject): string[] {
  return [...walkContexts(document, ROOT_CONTEXTS.openapi)]
    .filter((node) => isSchemaContext(node.context) && isJsonObject(node.value))
    .map((node) => node.pointer);
}

/** The local target of a `$ref` in the document, or the schema itself. */
function resolved(document: JsonObject, schema: JsonObject): JsonObject {
  const ref = getProp(schema, '$ref');
  if (typeof ref !== 'string' || !ref.startsWith('#')) return schema;
  const target = getAtPointer(document, decodeURIComponent(ref.slice(1)));
  return isJsonObject(target) ? target : {};
}

const noise: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom<unknown>(
    null,
    true,
    0,
    -1,
    1.5,
    2 ** 40,
    '',
    'x',
    'ÀB',
    'abcdefghijklmnopqrstuvwxyz0123456789-+',
    [],
    {},
  ),
  fc.jsonValue({ maxDepth: 2 }),
);

const mostly = (shaped: fc.Arbitrary<unknown>): fc.Arbitrary<unknown> =>
  fc.oneof({ weight: 5, arbitrary: shaped }, noise);

/** The properties of a schema and of its `allOf` members. */
function propertiesOf(document: JsonObject, schema: JsonObject, depth: number): JsonObject {
  const members = getProp(schema, 'allOf');
  const inherited =
    isJsonArray(members) && depth < 8
      ? members.filter(isJsonObject).map((member) => propertiesOf(document, resolved(document, member), depth + 1))
      : [];
  return Object.assign({}, ...inherited, getObject(schema, 'properties') ?? {}) as JsonObject;
}

/** Values shaped by the schema, with members dropped, unknown members added and values of other types. */
function valueOf(document: JsonObject, raw: JsonObject, depth: number): fc.Arbitrary<unknown> {
  const schema = resolved(document, raw);
  const choices = getProp(schema, 'enum');
  if (isJsonArray(choices) && choices.length > 0) return mostly(fc.constantFrom(...choices));
  if (depth > 4) return noise;
  const items = getProp(schema, 'items');
  if (isJsonObject(items)) return mostly(fc.array(valueOf(document, items, depth + 1), { maxLength: 3 }));
  const properties = propertiesOf(document, schema, 0);
  if (Object.keys(properties).length === 0) return noise;
  const members = Object.fromEntries(
    Object.entries(properties).map(([key, sub]) => [key, valueOf(document, isJsonObject(sub) ? sub : {}, depth + 1)]),
  );
  const extra = fc.option(fc.constantFrom('extra', 'x-y'), { nil: undefined });
  return mostly(
    fc
      .tuple(fc.record(members, { requiredKeys: [] }), extra, noise)
      .map(([object, key, value]): unknown => (key === undefined ? object : { ...object, [key]: value })),
  );
}

/** Both outcomes, serialized: the order of the violations is part of the result. */
function outcomes(subject: Subject, pointer: string, value: Json): readonly [string | undefined, string | undefined] {
  return [JSON.stringify(subject.jv.validate(pointer, value)), JSON.stringify(subject.ajv.validate(pointer, value))];
}

describe('documentValidator against Ajv', () => {
  it('gives the violations of every default and example of the fixture documents', () => {
    let checks = 0;
    let invalid = 0;
    for (const subject of SUBJECTS)
      for (const { schema, value } of [...walkContexts(subject.document, ROOT_CONTEXTS.openapi)].flatMap(valuesOf)) {
        const [actual, expected] = outcomes(subject, schema, value);
        checks++;
        if (expected !== '[]') invalid++;
        expect({ subject: subject.name, schema, actual }).toEqual({ subject: subject.name, schema, actual: expected });
      }
    expect(checks).toBeGreaterThan(100);
    expect(invalid).toBeGreaterThan(0);
  });

  it('gives the violations of values generated from every schema of the fixture documents', () => {
    const targets = SUBJECTS.flatMap((subject) =>
      schemaPointers(subject.document).map((pointer) => ({ subject, pointer })),
    );
    const seen = { violations: 0, uncompiled: 0 };
    fc.assert(
      fc.property(
        fc.constantFrom(...targets).chain(({ subject, pointer }) => {
          const schema = getAtPointer(subject.document, pointer);
          const values = valueOf(subject.document, isJsonObject(schema) ? schema : {}, 0);
          return fc.tuple(fc.constant(subject), fc.constant(pointer), values);
        }),
        ([subject, pointer, value]) => {
          const [actual, expected] = outcomes(subject, pointer, value as Json);
          if (expected === undefined) seen.uncompiled++;
          else if (expected !== '[]') seen.violations++;
          expect({ subject: subject.name, pointer, value, actual }).toEqual({
            subject: subject.name,
            pointer,
            value,
            actual: expected,
          });
        },
      ),
      { numRuns: 5000, seed: 20261213 },
    );
    expect(seen.violations).toBeGreaterThan(0);
  });

  it('treats a malformed pointer as the document and a missing one as not compiling, as Ajv does', () => {
    for (const subject of SUBJECTS.slice(0, 2))
      for (const pointer of ['', 'malformed', '/components/schemas/Missing'])
        expect(subject.jv.validate(pointer, { a: 1 })).toEqual(subject.ajv.validate(pointer, { a: 1 }));
  });

  it('agrees on schemas that are null, reference null or hold null members', () => {
    const schemas: JsonObject = {
      Null: null,
      ToNull: { type: 'object', properties: { a: { $ref: '#/components/schemas/Null' } } },
      ThroughNull: { $ref: '#/components/schemas/Null/x' },
      Members: { properties: { a: null } },
      Branches: { anyOf: [{}, null] },
      Additional: { additionalProperties: 'x' },
      Text: 'text',
      Ok: { type: 'string', pattern: '^\\p{Lu}+$' },
    };
    const document: JsonObject = { components: { schemas } };
    const jv = documentValidator(document);
    const ajv = ajvDocumentValidator(document);
    for (const name of Object.keys(schemas))
      for (const value of [{ a: 1 }, 'ÀB', 'ab'])
        expect({ name, outcome: jv.validate(`/components/schemas/${name}`, value) }).toEqual({
          name,
          outcome: ajv.validate(`/components/schemas/${name}`, value),
        });
    expect(jv.validate('/components/schemas/Null', 1)).toBeUndefined();
    expect(jv.validate('/components/schemas/Ok', 'ÀB')).toEqual([]);
  });
});
