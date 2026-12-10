import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import {
  MAX_NAME_BYTES,
  asciiFold,
  byteLength,
  decodeName,
  encodeName,
  isCanonicalName,
} from '../../src/store/index.ts';

describe('names', () => {
  it('keeps safe ASCII and percent-encodes the rest after NFC', () => {
    expect(encodeName('getApiV1Core_Symbol-2.x')).toBe('getApiV1Core_Symbol-2.x');
    expect(encodeName('a b/c%')).toBe('a%20b%2Fc%25');
    expect(encodeName('é')).toBe('%C3%A9');
    expect(encodeName('😀')).toBe('%F0%9F%98%80');
    expect(encodeName('')).toBe('');
  });

  it('encodes the first character of Windows reserved names and dot-only names, and a trailing dot', () => {
    expect(encodeName('CON')).toBe('%43ON');
    expect(encodeName('aux.v2')).toBe('%61ux.v2');
    expect(encodeName('COM1')).toBe('%43OM1');
    expect(encodeName('Console')).toBe('Console');
    expect(encodeName('.')).toBe('%2E');
    expect(encodeName('..')).toBe('%2E%2E');
    expect(encodeName('name.')).toBe('name%2E');
  });

  it('decodes and checks canonical encoding', () => {
    expect(decodeName('a%20b')).toBe('a b');
    expect(decodeName('%E0%A4%A')).toBeUndefined();
    expect(isCanonicalName('a%20b')).toBe(true);
    expect(isCanonicalName('a b')).toBe(false);
    expect(isCanonicalName('a%2fb')).toBe(false);
    expect(isCanonicalName('%')).toBe(false);
  });

  it('round-trips any NFC name', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme' }), (name) => {
        const nfc = name.normalize('NFC');
        const encoded = encodeName(nfc);
        expect(decodeName(encoded)).toBe(nfc);
        expect(isCanonicalName(encoded)).toBe(true);
        expect(encoded).toMatch(/^[A-Za-z0-9._%-]*$/);
      }),
    );
  });

  it('folds ASCII case only and measures bytes', () => {
    expect(asciiFold('AbÄ')).toBe('abÄ');
    expect(byteLength('é')).toBe(2);
    expect(MAX_NAME_BYTES).toBe(120);
  });
});
