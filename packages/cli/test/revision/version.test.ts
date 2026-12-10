import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import {
  BASE_VERSION,
  compareVersions,
  formatVersion,
  isSuccessor,
  nextMajor,
  nextRevision,
  parseVersion,
  type Version,
} from '../../src/revision/index.ts';

describe('version arithmetic', () => {
  it('parses and formats version keys', () => {
    expect(parseVersion('v2.13')).toEqual({ major: 2, minor: 13 });
    expect(parseVersion(BASE_VERSION)).toEqual({ major: 1, minor: 0 });
    for (const bad of ['v1', '1.0', 'v01.0', 'v1.00', 'v1.0.0', 'V1.0', ''])
      expect(parseVersion(bad), bad).toBeUndefined();
    const version = fc.record({ major: fc.nat(1000), minor: fc.nat(1000) });
    fc.assert(
      fc.property(version, (v) => {
        expect(parseVersion(formatVersion(v))).toEqual(v);
      }),
    );
  });

  it('orders versions numerically, not textually', () => {
    const sorted = ['v1.10', 'v1.2', 'v2.0', 'v1.0'].map((text) => parseVersion(text) ?? { major: 0, minor: 0 });
    expect(sorted.sort(compareVersions).map(formatVersion)).toEqual(['v1.0', 'v1.2', 'v1.10', 'v2.0']);
  });

  it('moves the revision or the major version', () => {
    const v: Version = { major: 2, minor: 1 };
    expect(formatVersion(nextRevision(v))).toBe('v2.2');
    expect(formatVersion(nextMajor(v))).toBe('v3.0');
    expect(isSuccessor(v, { major: 2, minor: 2 })).toBe(true);
    expect(isSuccessor(v, { major: 3, minor: 0 })).toBe(true);
    expect(isSuccessor(v, { major: 2, minor: 3 })).toBe(false);
    expect(isSuccessor(v, { major: 3, minor: 1 })).toBe(false);
    expect(isSuccessor(v, v)).toBe(false);
  });
});
