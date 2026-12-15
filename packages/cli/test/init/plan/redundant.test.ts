import { describe, expect, it } from 'vite-plus/test';
import { removeRedundantSiblings } from '../../../src/init/plan/redundant.ts';
import { getAtPointer, type JsonObject } from '../../../src/util/index.ts';

const SCHEMA = '/responses/200/content/application~1json/schema';
const ref = (name: string): string => '#/components/schemas/' + name;

function reduced(schemas: JsonObject, schema: JsonObject) {
  const content = { responses: { '200': { content: { 'application/json': { schema } } } } };
  const result = removeRedundantSiblings(schemas, [{ operationId: 'op', content }]);
  return getAtPointer(result.endpoints[0]?.content ?? null, SCHEMA);
}

describe('removeRedundantSiblings', () => {
  const schemas: JsonObject = {
    Pet: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        owner: { $ref: ref('Owner') },
        tags: { type: 'array', items: { type: 'string', minLength: 1 } },
      },
    },
    Owner: { type: 'object', properties: { id: { type: 'integer' } } },
    Untyped: { properties: { name: { type: 'string' } } },
    Tuple: { type: 'object', prefixItems: [], properties: { name: { type: 'string' } } },
  };

  it('keeps only the annotations of a reference whose sibling constraints the component already asserts', () => {
    const node = {
      $ref: ref('Pet'),
      description: 'A pet',
      'x-note': 1,
      type: 'object',
      required: ['name'],
      properties: { name: { type: 'string' }, owner: { type: 'object' }, tags: { items: { type: 'string' } } },
    };
    expect(reduced(schemas, node)).toEqual({ $ref: ref('Pet'), description: 'A pet', 'x-note': 1 });
  });

  it.each([
    [
      'a type the component does not declare',
      { $ref: ref('Untyped'), type: 'object', properties: { name: { type: 'string' } } },
    ],
    ['a required name the component does not require', { $ref: ref('Pet'), required: ['tags'], properties: {} }],
    ['a property the component lacks', { $ref: ref('Pet'), properties: { age: { type: 'integer' } } }],
    ['a narrower property', { $ref: ref('Pet'), properties: { name: { type: 'string', maxLength: 3 } } }],
    [
      'a keyword that is not a type, required, items or properties',
      { $ref: ref('Pet'), minProperties: 1, properties: {} },
    ],
    ['a component with scoped keywords', { $ref: ref('Tuple'), properties: { name: { type: 'string' } } }],
    ['scoped keywords beside the reference', { $ref: ref('Pet'), unevaluatedProperties: false, properties: {} }],
  ])('keeps %s', (_, node) => {
    expect(reduced(schemas, node)).toEqual(node);
  });

  it('leaves references without properties, to unknown components and component schemas that are not objects', () => {
    const plain = { $ref: ref('Pet'), required: ['name'] };
    expect(reduced(schemas, plain)).toEqual(plain);
    const unknown = { $ref: ref('Ghost'), properties: {} };
    expect(reduced(schemas, unknown)).toEqual(unknown);
    const result = removeRedundantSiblings(
      { ...schemas, Flag: true, View: { $ref: ref('Pet'), required: ['name'], properties: {} } },
      [],
    );
    expect(result.schemas['Flag']).toBe(true);
    expect(result.schemas['View']).toEqual({ $ref: ref('Pet') });
  });
});
