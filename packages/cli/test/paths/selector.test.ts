import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import { OPAQUE, ROOT_CONTEXTS, SEQUENCE, SET, listOf, object } from '../../src/oas/index.ts';
import {
  addressingOf,
  formatSelector,
  matchesSelector,
  parseSelector,
  selectorFor,
  selectorText,
  type Selector,
} from '../../src/paths/index.ts';

describe('parseSelector / formatSelector', () => {
  it('parses every selector form', () => {
    expect(parseSelector('-')).toEqual({ kind: 'append' });
    expect(parseSelector('0')).toEqual({ kind: 'index', index: 0 });
    expect(parseSelector('12')).toEqual({ kind: 'index', index: 12 });
    expect(parseSelector('[=name]')).toEqual({ kind: 'value', text: 'name' });
    expect(parseSelector('[=a,b]=c]')).toEqual({ kind: 'value', text: 'a,b]=c' });
    expect(parseSelector('[in=query,name=limit]')).toEqual({
      kind: 'fields',
      fields: [
        ['in', 'query'],
        ['name', 'limit'],
      ],
    });
    expect(parseSelector('[url=https://x/a\\,b\\=c\\\\]')).toEqual({
      kind: 'fields',
      fields: [['url', 'https://x/a,b=c\\']],
    });
  });

  it('refuses malformed segments', () => {
    for (const bad of ['01', 'x', '[]', '[x]', '[=', '[a=b', '[a=b\\]', '[a\\=b]', '[a=b,c]'])
      expect(parseSelector(bad), bad).toBeUndefined();
    expect(parseSelector('[a\\\\=b]')).toEqual({ kind: 'fields', fields: [['a\\', 'b']] });
  });

  it('formats so that parsing gives the selector back (property)', () => {
    const text = fc.string({ maxLength: 8 });
    const selector: fc.Arbitrary<Selector> = fc.oneof(
      fc.constant<Selector>({ kind: 'append' }),
      fc.nat().map<Selector>((index) => ({ kind: 'index', index })),
      text.map<Selector>((value) => ({ kind: 'value', text: value })),
      fc
        .array(fc.tuple(fc.string({ minLength: 1, maxLength: 4 }), text), { minLength: 1, maxLength: 3 })
        .map<Selector>((fields) => ({ kind: 'fields', fields })),
    );
    fc.assert(
      fc.property(selector, (s) => {
        expect(parseSelector(formatSelector(s))).toEqual(s);
      }),
      { numRuns: 500 },
    );
  });
});

describe('addressing and identity', () => {
  it('knows the keyed lists, the value sets and the positional arrays', () => {
    expect(addressingOf(listOf(object('Parameter')))).toEqual({ kind: 'fields', keys: ['in', 'name'] });
    expect(addressingOf(listOf(object('Server')))).toEqual({ kind: 'fields', keys: ['url'] });
    expect(addressingOf(listOf(object('Tag')))).toEqual({ kind: 'fields', keys: ['name'] });
    expect(addressingOf(SET)).toEqual({ kind: 'value' });
    expect(addressingOf(SEQUENCE)).toEqual({ kind: 'value' });
    expect(addressingOf(listOf(object('Schema')))).toEqual({ kind: 'index' });
    expect(addressingOf(listOf(OPAQUE))).toEqual({ kind: 'index' });
    expect(addressingOf(OPAQUE)).toEqual({ kind: 'index' });
    expect(addressingOf(ROOT_CONTEXTS.endpoint)).toEqual({ kind: 'index' });
  });

  it('derives the selector of an element', () => {
    const params = listOf(object('Parameter'));
    expect(selectorFor(params, { in: 'query', name: 'limit' }, 3)).toEqual({
      kind: 'fields',
      fields: [
        ['in', 'query'],
        ['name', 'limit'],
      ],
    });
    expect(selectorFor(params, { $ref: '#/p' }, 0)).toEqual({ kind: 'fields', fields: [['$ref', '#/p']] });
    expect(selectorFor(params, { in: 'query' }, 0)).toBeUndefined();
    expect(selectorFor(params, { in: 'query', name: { x: 1 } }, 0)).toBeUndefined();
    expect(selectorFor(params, 'x', 0)).toBeUndefined();
    expect(selectorFor(SET, 'id', 0)).toEqual({ kind: 'value', text: 'id' });
    expect(selectorFor(SEQUENCE, 2, 0)).toEqual({ kind: 'value', text: '2' });
    expect(selectorFor(SEQUENCE, { a: 1 }, 0)).toBeUndefined();
    expect(selectorFor(listOf(object('Schema')), { type: 'string' }, 4)).toEqual({ kind: 'index', index: 4 });
  });

  it('matches elements', () => {
    const fields: Selector = { kind: 'fields', fields: [['in', 'query']] };
    expect(matchesSelector(fields, { in: 'query', name: 'x' })).toBe(true);
    expect(matchesSelector(fields, { in: 'path' })).toBe(false);
    expect(matchesSelector(fields, { name: 'x' })).toBe(false);
    expect(matchesSelector(fields, { in: { query: 1 } })).toBe(false);
    expect(matchesSelector(fields, 'query')).toBe(false);
    expect(matchesSelector({ kind: 'fields', fields: [['n', '1']] }, { n: 1 })).toBe(true);
    expect(matchesSelector({ kind: 'value', text: 'a' }, 'a')).toBe(true);
    expect(matchesSelector({ kind: 'value', text: 'null' }, null)).toBe(true);
    expect(matchesSelector({ kind: 'value', text: '{}' }, {})).toBe(false);
    expect(matchesSelector({ kind: 'index', index: 0 }, 'a')).toBe(false);
    expect(matchesSelector({ kind: 'append' }, 'a')).toBe(false);
    expect(selectorText([1, 'a'])).toBe('[1,"a"]');
  });
});
