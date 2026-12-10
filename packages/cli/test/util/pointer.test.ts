import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import {
  childPointer,
  escapeSegment,
  formatPointer,
  getAtPointer,
  parsePointer,
  unescapeSegment,
} from '../../src/util/index.ts';

describe('pointer escaping', () => {
  it('escapes ~ and / per RFC 6901', () => {
    expect(escapeSegment('a/b~c')).toBe('a~1b~0c');
    expect(unescapeSegment('a~1b~0c')).toBe('a/b~c');
    expect(unescapeSegment('~01')).toBe('~1');
    expect(formatPointer([])).toBe('');
    expect(formatPointer(['paths', '/a/{b}', 0])).toBe('/paths/~1a~1{b}/0');
    expect(childPointer('/a', 'b/c')).toBe('/a/b~1c');
  });

  it('parse inverts format', () => {
    fc.assert(
      fc.property(fc.array(fc.string()), (segments) => {
        expect(parsePointer(formatPointer(segments))).toEqual(segments);
      }),
    );
  });

  it('rejects malformed pointers', () => {
    expect(parsePointer('a')).toBeUndefined();
    expect(parsePointer('/a~2')).toBeUndefined();
    expect(parsePointer('/a~')).toBeUndefined();
    expect(parsePointer('')).toEqual([]);
    expect(parsePointer('/')).toEqual(['']);
  });
});

describe('getAtPointer', () => {
  const doc = { a: { 'b/c': [10, { d: 'x' }] }, '': 1 };

  it('resolves members and canonical indices', () => {
    expect(getAtPointer(doc, '')).toBe(doc);
    expect(getAtPointer(doc, '/a/b~1c/1/d')).toBe('x');
    expect(getAtPointer(doc, '/')).toBe(1);
  });

  it('returns undefined for missing, non-canonical or inherited targets', () => {
    expect(getAtPointer(doc, '/a/b~1c/01')).toBeUndefined();
    expect(getAtPointer(doc, '/a/b~1c/-')).toBeUndefined();
    expect(getAtPointer(doc, '/a/b~1c/5')).toBeUndefined();
    expect(getAtPointer(doc, '/a/constructor')).toBeUndefined();
    expect(getAtPointer(doc, '/x/y/z')).toBeUndefined();
    expect(getAtPointer(doc, '/a/b~1c/0/x')).toBeUndefined();
    expect(getAtPointer(doc, 'bad')).toBeUndefined();
  });
});
