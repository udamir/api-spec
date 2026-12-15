import { describe, expect, it } from 'vite-plus/test';
import { isProjection } from '../../src/lint/shapes.ts';
import type { Json } from '../../src/util/index.ts';

const REF = './Item.yaml#/v1.0';

describe('isProjection', () => {
  it.each<[string, Json]>([
    ['a value that is not an object', [REF]],
    ['an object without a reference', { type: 'string', minLength: 1 }],
    ['a reference alone', { $ref: REF }],
    [
      'a reference with annotations, extensions, default and xml',
      { $ref: REF, description: 'd', 'x-note': 1, default: 'a', xml: { name: 'a' } },
    ],
    ['items that only annotate', { $ref: REF, items: { description: 'd', 'x-note': 1 } }],
    ['properties that only annotate', { $ref: REF, properties: { a: { title: 'A' }, b: { readOnly: true } } }],
  ])('is false for %s', (_, value) => {
    expect(isProjection(value)).toBe(false);
  });

  it.each<[string, Json]>([
    ['a keyword beside the reference', { $ref: REF, minLength: 1 }],
    ['an assertion in items', { $ref: REF, items: { description: 'd', minimum: 1 } }],
    ['items that are not one schema', { $ref: REF, items: [{ type: 'string' }] }],
    ['an assertion in a property', { $ref: REF, properties: { a: { title: 'A' }, b: { maxLength: 3 } } }],
    ['a boolean property schema', { $ref: REF, properties: { a: false } }],
    ['properties that are not a map', { $ref: REF, properties: ['a'] }],
  ])('is true for %s', (_, value) => {
    expect(isProjection(value)).toBe(true);
  });
});
