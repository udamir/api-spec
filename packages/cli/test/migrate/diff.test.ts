import { describe, expect, it } from 'vite-plus/test';
import { ROOT_CONTEXTS, childContext } from '../../src/oas/index.ts';
import type { Json } from '../../src/util/index.ts';
import { diffContent } from '../../src/migrate/diff.ts';
import { replayLists, sameContent } from '../../src/migrate/replay.ts';

function p(name: string, extra: Readonly<Record<string, Json>> = {}): Json {
  return { name, in: 'query', ...extra };
}

const SCHEMA = childContext(ROOT_CONTEXTS['schema-model'], 'v1.0', {});
const ENDPOINT = ROOT_CONTEXTS.endpoint;

function roundTrip(before: Json, after: Json, context = SCHEMA): void {
  const { lists } = diffContent(before, after, context);
  const replayed = replayLists(before, context, lists);
  expect(replayed).toBeDefined();
  expect(sameContent(replayed ?? null, after, { kind: 'schema-model', model: context === SCHEMA })).toBe(true);
}

describe('diffContent', () => {
  it('records nothing for equal contents', () => {
    expect(diffContent({ type: 'string' }, { type: 'string' }, SCHEMA)).toEqual({
      lists: {},
      reorders: [],
      wholeNodes: [],
      renames: [],
    });
  });

  it('records changes at the deepest differing node of maps', () => {
    const before = { type: 'object', properties: { a: { type: 'string', maxLength: 3 }, b: { type: 'string' } } };
    const after = { type: 'object', properties: { a: { type: 'string', maxLength: 5 }, c: { type: 'integer' } } };
    expect(diffContent(before, after, SCHEMA)).toMatchObject({
      lists: {
        remove: [{ path: '/properties/b' }],
        update: [{ path: '/properties/a/maxLength', value: 5 }],
        add: [{ path: '/properties/c', value: { type: 'integer' } }],
      },
    });
    roundTrip(before, after);
  });

  it('updates an ordered map whose order an add cannot express, and hints a rename', () => {
    const before = { properties: { a: { type: 'string' }, b: { type: 'string' } } };
    const after = { properties: { z: { type: 'string' }, b: { type: 'string' } } };
    const diff = diffContent(before, after, SCHEMA);
    expect(diff.lists).toEqual({ update: [{ path: '/properties', value: after.properties }] });
    expect(diff.renames).toEqual([{ parent: '/properties', from: 'a', to: 'z' }]);
    expect(diff.wholeNodes).toEqual(['/properties']);
    roundTrip(before, after);
  });

  it("drops map member order with positions: 'append' (capture); keyed-array members that moved update whole", () => {
    const append = { positions: 'append' } as const;
    const before = { properties: { a: { type: 'string' }, b: { type: 'string' } } };
    const inserted = { properties: { a: { type: 'string' }, z: { type: 'string' }, b: { type: 'string' } } };
    expect(diffContent(before, inserted, SCHEMA).wholeNodes).toEqual(['/properties']);
    const dropped = diffContent(before, inserted, SCHEMA, append);
    expect(dropped.lists).toEqual({ add: [{ path: '/properties/z', value: { type: 'string' } }] });
    expect(dropped.wholeNodes).toEqual([]);
    const moved = { properties: { b: { type: 'string' }, a: { type: 'string' } } };
    expect(diffContent(before, moved, SCHEMA, append)).toMatchObject({ lists: {}, wholeNodes: [] });
    const params = { parameters: [p('a'), p('b')] };
    const between = { parameters: [p('a'), p('c'), p('b')] };
    expect(diffContent(params, between, ENDPOINT, append).lists).toEqual({
      add: [{ path: '/parameters/-', value: p('c') }],
    });
    expect(diffContent(params, between, ENDPOINT).wholeNodes).toEqual(['/parameters']);
    const swapped = { parameters: [p('b'), p('a')] };
    expect(diffContent(params, swapped, ENDPOINT, append).wholeNodes).toEqual(['/parameters']);
  });

  it('adds and removes set members by value; the order of a set does not matter', () => {
    const before = { required: ['a', 'b'] };
    const after = { required: ['c', 'a'] };
    expect(diffContent(before, after, SCHEMA).lists).toEqual({
      remove: [{ path: '/required/[=b]' }],
      add: [{ path: '/required/-', value: 'c' }],
    });
    roundTrip(before, after);
  });

  it('pairs keyed list elements by identity and updates a reordered sequence whole', () => {
    const before = { parameters: [p('a'), p('b', { required: true })] };
    const after = { parameters: [p('a', { description: 'x' }), p('c')] };
    expect(diffContent(before, after, ENDPOINT).lists).toEqual({
      remove: [{ path: '/parameters/[in=query,name=b]' }],
      add: [
        { path: '/parameters/[in=query,name=a]/description', value: 'x' },
        { path: '/parameters/-', value: p('c') },
      ],
    });
    const reordered = { parameters: [p('b', { required: true }), p('a')] };
    expect(diffContent(before, reordered, ENDPOINT).lists).toEqual({
      update: [{ path: '/parameters', value: reordered.parameters }],
    });
    expect(diffContent(before, reordered, ENDPOINT).wholeNodes).toEqual(['/parameters']);
    const anonymous = { parameters: [{ in: 'query' }] };
    expect(diffContent(before, anonymous, ENDPOINT).lists).toEqual({
      update: [{ path: '/parameters', value: anonymous.parameters }],
    });
  });

  it('addresses index-addressed arrays by position: edits, appends, truncations, reorders', () => {
    const a = { type: 'string' };
    const b = { type: 'integer' };
    const c = { type: 'boolean' };
    expect(diffContent({ allOf: [a, b] }, { allOf: [a, c] }, SCHEMA).lists).toEqual({
      update: [{ path: '/allOf/1/type', value: 'boolean' }],
    });
    expect(diffContent({ allOf: [a] }, { allOf: [a, b] }, SCHEMA).lists).toEqual({
      add: [{ path: '/allOf/-', value: b }],
    });
    expect(diffContent({ allOf: [a, b, c] }, { allOf: [a] }, SCHEMA).lists).toEqual({
      remove: [{ path: '/allOf/2' }, { path: '/allOf/1' }],
    });
    roundTrip({ allOf: [a, b, c] }, { allOf: [a] });
    const reorder = diffContent({ allOf: [a, b] }, { allOf: [b, a] }, SCHEMA);
    expect(reorder).toMatchObject({ lists: { update: [{ path: '/allOf', value: [b, a] }] }, reorders: ['/allOf'] });
    expect(diffContent({ allOf: [a, b] }, { allOf: [c] }, SCHEMA).lists).toEqual({
      update: [{ path: '/allOf', value: [c] }],
    });
  });

  it('replaces opaque values and values of another kind whole', () => {
    expect(diffContent({ examples: [{ a: 1 }] }, { examples: [{ a: 2 }] }, SCHEMA).lists).toEqual({
      update: [{ path: '/examples', value: [{ a: 2 }] }],
    });
    expect(diffContent({ type: 'string' }, { type: ['string', 'null'] }, SCHEMA).lists).toEqual({
      update: [{ path: '/type', value: ['string', 'null'] }],
    });
  });
});
