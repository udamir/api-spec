import { describe, expect, it } from 'vite-plus/test';
import type { Origin, OriginIndex } from '../../src/assemble/index.ts';
import type { Json, JsonObject } from '../../src/util/index.ts';
import { lookupSourceMap, renamedComponents, sourceMap, type Lineage } from '../../src/bundle/sourcemap.ts';

/** Every pre-document pointer is its own origin in `tree.yaml`, without ranges. */
const IDENTITY: OriginIndex = {
  lookup: (pointer): Origin => ({ file: 'tree.yaml', pointer, role: 'definition' }),
  entries: () => [],
};

function lineage(pre: JsonObject, origins: OriginIndex = IDENTITY): Lineage {
  return { pre, relocations: new Map(), renamed: new Map(), origins };
}

function mapOf(output: Json, pre: JsonObject, origins?: OriginIndex) {
  return sourceMap({ output, lineage: lineage(pre, origins), file: 'out.yaml', sourceDigest: 'd' }).mappings;
}

describe('sourceMap', () => {
  it('lists only pointers whose origin is not the parent origin extended', () => {
    const pre: JsonObject = { a: { b: 1 }, c: { $ref: '#/a' } };
    expect(mapOf({ a: { b: 1 }, c: { b: 1 } }, pre)).toEqual({
      '': { file: 'tree.yaml', pointer: '', role: 'definition' },
      '/c/b': { file: 'tree.yaml', pointer: '/a/b', role: 'definition' },
    });
  });

  it('stops at malformed, cyclic and unknown references', () => {
    const pre: JsonObject = {
      bad: { $ref: '#nope' },
      enc: { $ref: '#/%E0%A4%A' },
      loop: { $ref: '#/loop' },
      ext: { $ref: 'other.yaml' },
    };
    const output = { bad: { x: 1 }, enc: { x: 1 }, loop: { x: 1 }, ext: { x: 1 }, gone: { allOf: [1] } };
    expect(Object.keys(mapOf(output, pre))).toEqual(['']);
  });

  it('caps the candidates of long allOf chains', () => {
    const members = Array.from({ length: 40 }, (_, index) => ({ [`k${index}`]: index }));
    const pre: JsonObject = { s: { allOf: members } };
    const mappings = mapOf({ s: { k1: 1, k39: 39 } }, pre);
    expect(mappings['/s/k1']).toEqual({ file: 'tree.yaml', pointer: '/s/allOf/1/k1', role: 'definition' });
    expect(mappings['/s/k39']).toBeUndefined();
  });

  it('maps without origins and with ranges', () => {
    const none: OriginIndex = { lookup: () => undefined, entries: () => [] };
    expect(mapOf({ a: 1 }, { a: 1 }, none)).toEqual({});
    const ranged: OriginIndex = {
      lookup: (pointer) => ({
        file: 'f.yaml',
        pointer: pointer === '/a' ? '/x' : pointer,
        role: 'generated',
        range: { startLine: 1, startColumn: 1, endLine: 2, endColumn: 1 },
      }),
      entries: () => [],
    };
    expect(mapOf({ a: 1 }, { a: 1 }, ranged)['/a']).toEqual({
      file: 'f.yaml',
      pointer: '/x',
      role: 'generated',
      range: { startLine: 1, startColumn: 1, endLine: 2, endColumn: 1 },
    });
  });

  it('follows relocations and renamed components', () => {
    const pre: JsonObject = { components: { schemas: { A: { type: 'string' } } } };
    const map = sourceMap({
      output: { components: { schemas: { ARequest: { type: 'string' } } } },
      lineage: {
        ...lineage(pre),
        relocations: new Map([['/components/schemas/A', '/paths/x']]),
        renamed: renamedComponents(new Map([['A', { request: 'ARequest', response: 'AResponse' }]])),
      },
      file: 'out.yaml',
      sourceDigest: 'd',
    });
    expect(lookupSourceMap(map, '/components/schemas/ARequest/type')).toEqual({
      file: 'tree.yaml',
      pointer: '/paths/x/type',
    });
    expect(lookupSourceMap(map, 'not a pointer')).toEqual({ file: 'tree.yaml', pointer: '' });
  });
});
