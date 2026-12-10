import { beforeEach, describe, expect, it } from 'vite-plus/test';
import type { Json, JsonObject } from '../../src/util/index.ts';
import { NodeFactory, buildModel, firstDifference, pairCycleMembers, type ModelNode } from '../../src/compare/index.ts';

let nodes = new NodeFactory();
const leaf = (value: Json, src: string): ModelNode => nodes.leaf(value, src);

beforeEach(() => {
  nodes = new NodeFactory();
});

function doc(schema: Json, schemas: JsonObject = {}): JsonObject {
  return {
    openapi: '3.1.0',
    paths: {
      '/p': { get: { responses: { '200': { description: 'ok', content: { 'application/json': { schema } } } } } },
    },
    components: { schemas },
  };
}

function operation(document: JsonObject): ModelNode {
  const node = buildModel(document).operations.get('GET /p');
  if (node === undefined) throw new Error('no operation');
  return node;
}

describe('firstDifference on plain nodes', () => {
  it('reports moved keys of protected maps, missing and added members', () => {
    const before = nodes.map(
      [
        ['a', leaf(1, '/m/a')],
        ['b', leaf(2, '/m/b')],
      ],
      '/m',
      true,
    );
    const moved = nodes.map(
      [
        ['b', leaf(2, '/n/b')],
        ['a', leaf(1, '/n/a')],
      ],
      '/n',
      true,
    );
    expect(firstDifference(before, moved)).toEqual({ before: '/m/a', after: '/n/b' });
    const fewer = nodes.map([['a', leaf(1, '/n/a')]], '/n', true);
    expect(firstDifference(before, fewer)).toEqual({ before: '/m/b', after: '/n' });
    const more = nodes.map(
      [
        ['a', leaf(1, '/n/a')],
        ['b', leaf(2, '/n/b')],
        ['c', leaf(3, '/n/c')],
      ],
      '/n',
    );
    expect(
      firstDifference(
        nodes.map(
          [
            ['a', leaf(1, '/m/a')],
            ['b', leaf(2, '/m/b')],
          ],
          '/m',
        ),
        more,
      ),
    ).toEqual({ before: '/m', after: '/n/c' });
    const renamed = nodes.map(
      [
        ['a', leaf(1, '/n/a')],
        ['c', leaf(2, '/n/c')],
      ],
      '/n',
      true,
    );
    expect(firstDifference(before, renamed)).toEqual({ before: '/m/b', after: '/n' });
  });

  it('reports $ref members at their own position and follows documents', () => {
    const before = nodes.map([['$ref', leaf('x', '/target')]], '/m');
    const after = nodes.map([['$ref', leaf('y', '/other')]], '/n');
    expect(firstDifference(before, after)).toEqual({ before: '/m/$ref', after: '/n/$ref' });
    const added = nodes.map(
      [
        ['$ref', leaf('y', '/other')],
        ['k', leaf(1, '/n/k')],
      ],
      '/n',
    );
    expect(firstDifference(before, added)).toEqual({ before: '/m/$ref', after: '/n/$ref' });
    expect(firstDifference(nodes.map([], '/m'), nodes.map([['$ref', leaf('y', '/z')]], '/n'))).toEqual({
      before: '/m',
      after: '/n/$ref',
    });
    const docs = { before: { m: { k: 41 } }, after: { n: { k: { $ref: '#/x' } } } };
    const x = nodes.map([['k', leaf(41, '/shared')]], '/m');
    const y = nodes.map([['k', leaf(42, '/target')]], '/n');
    expect(firstDifference(x, y, docs)).toEqual({ before: '/m/k', after: '/target' });
    expect(firstDifference(x, y, { before: {}, after: {} })).toEqual({ before: '/shared', after: '/target' });
  });

  it('compares sequences by position and sets by membership', () => {
    const seq = (values: readonly number[], src: string): ModelNode =>
      nodes.seq(
        values.map((value, index) => leaf(value, `${src}/${index}`)),
        src,
      );
    expect(
      firstDifference(seq([1, 2], '/a'), seq([1, 3], '/b'), { before: { a: [1, 2] }, after: { b: [1, 3] } }),
    ).toEqual({ before: '/a/1', after: '/b/1' });
    expect(firstDifference(seq([1], '/c'), seq([1, 7], '/d'))).toEqual({ before: '/c', after: '/d/1' });
    expect(firstDifference(seq([1, 8], '/e'), seq([3], '/f'), { before: { e: [1, 8] }, after: { f: [3] } })).toEqual({
      before: '/e/0',
      after: '/f/0',
    });
    const set = (values: readonly number[], src: string): ModelNode =>
      nodes.set(
        values.map((value) => leaf(value, `${src}/${value}`)),
        src,
      );
    expect(firstDifference(set([201, 202], '/a'), set([202, 203], '/b'))).toEqual({
      before: '/a/201',
      after: '/b/203',
    });
    expect(firstDifference(leaf(5, '/g'), seq([9], '/h'))).toEqual({ before: '/g', after: '/h' });
    expect(firstDifference(leaf(11, '/i'), leaf(12, '/j'))).toEqual({ before: '/i', after: '/j' });
    expect(firstDifference(nodes.cycle(0, '/a'), nodes.cycle(1, '/b'))).toEqual({ before: '/a', after: '/b' });
  });
});

function list(extra: JsonObject = {}, name = 'L'): JsonObject {
  return doc(
    { $ref: `#/components/schemas/${name}` },
    { [name]: { type: 'object', properties: { next: { $ref: `#/components/schemas/${name}` }, ...extra } } },
  );
}

function table(members: readonly ModelNode[]): { readonly members: readonly ModelNode[]; readonly hash: string } {
  return {
    members,
    hash: NodeFactory.digest(
      'T',
      members.map((node) => node.hash),
    ),
  };
}

function srcTable(srcs: readonly string[]): { readonly members: readonly ModelNode[]; readonly index: number } {
  return { members: srcs.map((src) => new NodeFactory().leaf(src, src)), index: 0 };
}

describe('firstDifference inside reference cycles', () => {
  it('pairs members by definition pointer and finds the change inside', () => {
    const pair = firstDifference(operation(list()), operation(list({ value: { type: 'string' } })), {
      before: list(),
      after: list({ value: {} }),
    });
    expect(pair).toEqual({
      before: '/components/schemas/L/properties',
      after: '/components/schemas/L/properties/value',
    });
    expect(firstDifference(operation(list()), operation(list({}, 'M')))).toBeUndefined();
  });

  it('reports members missing on one side and pairs renamed tables by index', () => {
    const two = doc(
      { $ref: '#/components/schemas/A' },
      {
        A: { properties: { b: { $ref: '#/components/schemas/B' } } },
        B: { properties: { a: { $ref: '#/components/schemas/A' } } },
      },
    );
    const one = doc(
      { $ref: '#/components/schemas/A' },
      { A: { properties: { b: { $ref: '#/components/schemas/A' } } } },
    );
    expect(firstDifference(operation(two), operation(one))).toEqual({
      before: '/components/schemas/A/properties/b',
      after: '/components/schemas/A/properties/b',
    });
    const symmetric = (entry: string): JsonObject =>
      doc(
        { $ref: `#/components/schemas/${entry}` },
        {
          A: { properties: { n: { $ref: '#/components/schemas/B' } } },
          B: { properties: { n: { $ref: '#/components/schemas/A' } } },
        },
      );
    expect(firstDifference(operation(symmetric('A')), operation(symmetric('B')))).toEqual({
      before: '/components/schemas/A/properties/n',
      after: '/components/schemas/B/properties/n',
    });
  });

  it('treats renumbered cycle references as equal when the members pair', () => {
    for (const shape of ['map', 'seq'] as const) {
      const wrap = (child: ModelNode, src: string): ModelNode =>
        shape === 'map' ? nodes.map([['k', child]], src) : nodes.seq([child], src);
      const x = wrap(nodes.cycle(1, '/x/k'), '/x');
      const y =
        shape === 'map'
          ? nodes.map(
              [
                ['k', nodes.cycle(0, '/y/k')],
                ['v', leaf(1, '/y/v')],
              ],
              '/y',
            )
          : nodes.seq([nodes.cycle(0, '/y/0'), leaf(1, '/y/1')], '/y');
      const x2 = wrap(nodes.cycle(0, '/x/k'), '/x');
      const y2 =
        shape === 'map'
          ? nodes.map(
              [
                ['k', nodes.cycle(1, '/y/k')],
                ['v', leaf(1, '/y/v')],
              ],
              '/y',
            )
          : nodes.seq([nodes.cycle(1, '/y/0'), leaf(1, '/y/1')], '/y');
      const before = nodes.member(x, table([x, y]), 0);
      const after = nodes.member(x2, table([y2, x2]), 1);
      expect(firstDifference(before, after), shape).toEqual({ before: '/x', after: '/x' });
    }
  });

  it('reports a member one table has and the other lacks', () => {
    const x = nodes.map([['k', leaf('x', '/x/k')]], '/x');
    const y = nodes.map([['k', leaf('y', '/y/k')]], '/y');
    const big = table([x, y]);
    const small = table([x]);
    const enteredBig = nodes.member(x, big, 0);
    const enteredSmall = nodes.member(x, small, 0);
    expect(firstDifference(enteredBig, enteredSmall)).toEqual({ before: '/y', after: '/x' });
    expect(firstDifference(enteredSmall, enteredBig)).toEqual({ before: '/x', after: '/y' });
  });

  it('pairs cycle members by pointer or by index', () => {
    expect([...pairCycleMembers(srcTable(['/a', '/b']), srcTable(['/b', '/a']))]).toEqual([
      [0, 1],
      [1, 0],
    ]);
    expect([...pairCycleMembers(srcTable(['/a', '/b']), srcTable(['/x']))]).toEqual([[0, 0]]);
  });
});
