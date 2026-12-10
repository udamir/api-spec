import { describe, expect, it } from 'vite-plus/test';
import { compileJsonSchema } from '../../src/util/index.ts';

describe('compileJsonSchema', () => {
  const validate = compileJsonSchema({
    type: 'object',
    additionalProperties: false,
    required: ['a'],
    properties: { a: { type: 'string' }, b: { type: 'array', items: { type: 'integer' } } },
  });

  it('returns no violation for a valid value', () => {
    expect(validate({ a: 'x', b: [1] })).toEqual([]);
  });

  it('reports typed, sorted, unique violations', () => {
    expect(validate({ b: [1, 'x', 'y'], c: 1, d: 2 })).toEqual([
      { pointer: '/a', keyword: 'required' },
      { pointer: '/b/1', keyword: 'type' },
      { pointer: '/b/2', keyword: 'type' },
      { pointer: '/c', keyword: 'additionalProperties' },
      { pointer: '/d', keyword: 'additionalProperties' },
    ]);
    expect(validate('x')).toEqual([{ pointer: '', keyword: 'type' }]);
  });

  it('throws for an invalid schema', () => {
    expect(() => compileJsonSchema({ type: 'nonsense' })).toThrow();
  });
});
