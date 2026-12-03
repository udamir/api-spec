/**
 * `cyclic-allof` and `deep-allof`: reference graphs whose compositions make the bundle merge (`allof-merge`) walk the
 * same schemas through many paths (adopted from the verification harness's `cyclic` generator, verify/performance
 * e180dd7). Every schema `Node<i>` is the body of two endpoints; every fifth one is
 * `allOf: [$ref <another node>, <own object>]`, where the own object carries the node's edges under the same names as
 * the referenced node's (`next`, `chord`, `skip`), so the merge pairs two whole reference chains, and a `p0` array
 * where every plain node's `p0` is a scalar: compositions that contradict on purpose, at the top and (by the random
 * scalars of the paired nodes) at nested positions. `check` and `bundle` must report them (BD-001, exit 1) once per
 * source position, not per reference path (performance-003), within seconds and bounded memory however many paths
 * reach them (performance-001, -002).
 *
 * - `cyclic-allof`: a ring (`next` → i+1 mod n) with chords (`chord` → 7i+3 mod n), the compositions over i+2: one
 *   reference cycle through every schema and through `allOf` (mutual recursion inside `schemas/`, a recursive group
 *   under the user decision D6). Migration `RING-1` adds a property to `Node0`.
 * - `deep-allof`: an acyclic DAG (`next` → i+1, `skip` → i+2), the compositions over i+3. Migration `GRAPH-1`
 *   adds a property to the last node, so its cascade climbs every path of the DAG.
 */
import type { Json } from '../../../src/util/index.ts';
import { allPaths, contract, objectSchema, scalarProperty, type ResourceSpec } from '../openapi.ts';
import type { Generated, Profile, Scale, StepName } from '../profile.ts';
import { prng, type Prng } from '../prng.ts';

type Shape = 'cyclic' | 'deep';

const NODES: Readonly<Record<Shape, Readonly<Record<Scale, number>>>> = {
  cyclic: { smoke: 10, full: 20 },
  deep: { smoke: 20, full: 50 },
};

/** Where node `i` points (property name → node index) and which node its composition references, if any. */
interface Edges {
  readonly refs: Readonly<Record<string, number>>;
  readonly composes?: number;
}

function cyclicEdges(i: number, n: number): Edges {
  const refs = { next: (i + 1) % n, chord: (i * 7 + 3) % n };
  return i % 5 === 4 ? { refs, composes: (i + 2) % n } : { refs };
}

function deepEdges(i: number, n: number): Edges {
  const refs: Record<string, number> = {};
  if (i + 1 < n) refs['next'] = i + 1;
  if (i + 2 < n) refs['skip'] = i + 2;
  return i % 5 === 4 && i + 3 < n ? { refs, composes: i + 3 } : { refs };
}

const EDGES: Readonly<Record<Shape, (i: number, n: number) => Edges>> = { cyclic: cyclicEdges, deep: deepEdges };

const nodeRef = (target: number): Json => ({ $ref: `#/components/schemas/Node${target}` });

const names = (refs: Readonly<Record<string, number>>): Record<string, string> =>
  Object.fromEntries(Object.entries(refs).map(([property, target]) => [property, `Node${target}`]));

/** The planted contradiction: an array where the referenced node's `p0` is a scalar. */
const CONTRADICTION: Json = { type: 'array', description: 'Contradicts the scalar p0.', items: { type: 'string' } };

/** The own object of a composed node: `p0` (the contradiction), `c<k>` scalars and its edges. */
function ownPart(rng: Prng, i: number, refs: Readonly<Record<string, number>>): Json {
  const properties: Record<string, Json> = { p0: CONTRADICTION };
  const scalars = rng.between(2, 4);
  for (let k = 0; k < scalars; k++) properties[`c${k}`] = scalarProperty(rng, `Field c${k}.`);
  for (const [property, target] of Object.entries(refs)) properties[property] = nodeRef(target);
  return { type: 'object', description: `Node ${i}, its own part.`, required: ['c0'], properties };
}

function schemas(shape: Shape, n: number): Record<string, Json> {
  const rng = prng(`${shape}-allof`);
  const out: Record<string, Json> = {};
  for (let i = 0; i < n; i++) {
    const edges = EDGES[shape](i, n);
    out[`Node${i}`] =
      edges.composes === undefined
        ? objectSchema({
            rng,
            description: `Node ${i} of the graph.`,
            scalars: rng.between(3, 6),
            refs: names(edges.refs),
          })
        : { description: `Node ${i}, composed.`, allOf: [nodeRef(edges.composes), ownPart(rng, i, edges.refs)] };
  }
  return out;
}

function generateGraph(shape: Shape, n: number): Generated {
  if (n < 5) throw new Error(`${shape}-allof: at least 5 nodes (got ${n})`);
  const specs: ResourceSpec[] = Array.from({ length: n }, (_, i) => ({
    segments: ['graph', `node${i}`],
    name: `Node${i}`,
    schema: `Node${i}`,
    tag: 'graph',
    operations: 2,
  }));
  const target = shape === 'cyclic' ? 0 : n - 1;
  const file = `schemas/Node${target}.yaml`;
  const tag = shape === 'cyclic' ? 'RING-1' : 'GRAPH-1';
  return {
    input: contract({ title: `${shape}-allof`, paths: allPaths(specs), schemas: schemas(shape, n), tags: ['graph'] }),
    migrations: [
      {
        migration: tag,
        tag,
        title: `Add a note to node ${target}`,
        changes: [
          {
            file,
            add: [{ path: '/properties/note', value: { type: 'string', description: 'Free text.', maxLength: 64 } }],
          },
        ],
      },
    ],
    edits: [],
    expectedFiles: [file],
    shape: {
      schemas: n,
      compositions: Array.from({ length: n }, (_, i) => EDGES[shape](i, n)).filter((e) => e.composes !== undefined)
        .length,
      endpoints: n * 2,
    },
  };
}

/** The planted contradictions are errors: `check`, `fix --plan` and `bundle` end with exit 1. */
const EXITS = { check: 1, 'fix-plan': 1, bundle: 1 } as const;

const STEPS: readonly StepName[] = [
  'init',
  'migration-apply',
  'check',
  'fix-plan',
  'bundle',
  'diff',
  'changelog',
  'merge-file',
];

export const CYCLIC_ALLOF: Profile = {
  name: 'cyclic-allof',
  stresses: 'reference cycles through allOf: composition, cascade, compose issues',
  generate: (scale) => generateGraph('cyclic', NODES.cyclic[scale]),
  history: 'branch',
  steps: STEPS,
  exits: EXITS,
  pending: [],
  sweep: {
    unit: 'schemas',
    sizes: { smoke: [10, 15, 20], full: [10, 20, 40, 80] },
    generate: (n) => generateGraph('cyclic', n),
  },
};

export const DEEP_ALLOF: Profile = {
  name: 'deep-allof',
  stresses: 'deep acyclic allOf graphs: composition depth, compose issues',
  generate: (scale) => generateGraph('deep', NODES.deep[scale]),
  history: 'branch',
  steps: STEPS,
  exits: EXITS,
  knownDefects: {
    // performance-007: the reports list a shared model's change once per reference path (175 to 200 MB, about 2 GB RSS)
    smoke: { diff: 'performance-007', changelog: 'performance-007' },
    // tests-01, the same root cause in compare: a change list holds one change per reference path, so it grows with the
    // paths of the DAG; at 50 nodes `properties` spreads one into `push` past V8's argument limit (RangeError, exit 4)
    // in apply and changelog; check, fix --plan and bundle then see the unapplied migration (RV-016, exit 6)
    full: {
      'migration-apply': 'tests-01',
      check: 'tests-01',
      'fix-plan': 'tests-01',
      bundle: 'tests-01',
      changelog: 'tests-01',
    },
  },
  pending: [],
  sweep: {
    unit: 'schemas',
    sizes: { smoke: [20, 40, 80], full: [25, 50, 100, 200] },
    generate: (n) => generateGraph('deep', n),
  },
};
