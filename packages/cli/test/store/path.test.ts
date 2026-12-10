import { describe, expect, it } from 'vite-plus/test';
import { AspecError } from '../../src/util/index.ts';
import { checkRepoPath, isRepoPath, parentOf, underPrefix } from '../../src/store/index.ts';

describe('repository paths', () => {
  it('accepts canonical relative paths only', () => {
    expect(isRepoPath('api/a.yaml')).toBe(true);
    expect(isRepoPath('.hidden/x')).toBe(true);
    for (const bad of ['', '/abs', 'a//b', 'a/', './a', 'a/../b', '..', 'a\\b', 'a\0b']) {
      expect(isRepoPath(bad)).toBe(false);
    }
    expect(checkRepoPath('a/b')).toBe('a/b');
    expect(() => checkRepoPath('../x')).toThrow(AspecError);
  });

  it('tests folder prefixes and parents', () => {
    expect(underPrefix()('x')).toBe(true);
    expect(underPrefix('api')('api/a')).toBe(true);
    expect(underPrefix('api/')('api/a')).toBe(true);
    expect(underPrefix('api')('apix/a')).toBe(false);
    expect(() => underPrefix('../x')).toThrow(AspecError);
    expect(parentOf('a/b/c')).toBe('a/b');
    expect(parentOf('c')).toBe('');
  });
});
