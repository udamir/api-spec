/**
 * Reference-graph contracts for the composition bounds (performance-001..003), ported from the performance verifier's
 * `cyclic` generator (branch verify/performance, test/verify/perf/cyclic.ts): `n` schemas `Node<i>` with scalar
 * properties `p0..`, reference properties by shape, and every fifth schema an `allOf` over a later one (`allof`), each
 * the body of two operations. Shapes, combined freely:
 *
 * - `ring`: `next` → `Node<i+1 mod n>` (one big cycle); `chain`: `next` → `Node<i+1>` (acyclic);
 * - `dag`: `next` → `Node<i+1>` and `skip` → `Node<i+2>` (acyclic, exponentially many paths);
 * - `chord`: `chord` → `Node<7i+3 mod n>`; `self`: `self` → `Node<i>` on every third;
 * - `allof`: `Node<i>` for `i mod 5 = 4` is `allOf: [Node<i+2 mod n> (i+3 for dag), its own object]`.
 *
 * The same seed gives the same contract (byte-identical) on every machine.
 */
import type { Json, JsonObject } from '../../src/util/index.ts';
import { allPaths, contract, objectSchema, type ResourceSpec } from '../load/openapi.ts';
import { prng } from '../load/prng.ts';

export type CyclicFeature = 'ring' | 'chain' | 'dag' | 'chord' | 'self' | 'allof';

/** Per feature: the property it adds and its target index, or `undefined` where it adds none. */
const EDGES: readonly (readonly [CyclicFeature, string, (i: number, n: number) => number | undefined])[] = [
  ['ring', 'next', (i, n) => (i + 1) % n],
  ['chain', 'next', (i, n) => (i + 1 < n ? i + 1 : undefined)],
  ['dag', 'next', (i, n) => (i + 1 < n ? i + 1 : undefined)],
  ['dag', 'skip', (i, n) => (i + 2 < n ? i + 2 : undefined)],
  ['chord', 'chord', (i, n) => (i * 7 + 3) % n],
  ['self', 'self', (i) => (i % 3 === 0 ? i : undefined)],
];

function refsOf(features: ReadonlySet<CyclicFeature>, i: number, n: number): Record<string, string> {
  const refs: Record<string, string> = {};
  for (const [feature, property, target] of EDGES) {
    const to = features.has(feature) ? target(i, n) : undefined;
    if (to !== undefined) refs[property] = `Node${to}`;
  }
  return refs;
}

/** The contract of `n` schemas with the given features. */
export function cyclicContract(features: readonly CyclicFeature[], n: number): JsonObject {
  const set = new Set(features);
  const rng = prng('cyclic');
  const schemas: Record<string, Json> = {};
  for (let i = 0; i < n; i++) {
    const body = objectSchema({ rng, description: `Node ${i}.`, scalars: rng.between(3, 6), refs: refsOf(set, i, n) });
    const base = set.has('dag') ? Math.min(i + 3, n - 1) : (i + 2) % n;
    schemas[`Node${i}`] =
      i % 5 === 4 && i + 1 < n && set.has('allof')
        ? { description: `Node ${i}, composed.`, allOf: [{ $ref: `#/components/schemas/Node${base}` }, body] }
        : body;
  }
  const specs: ResourceSpec[] = Array.from({ length: n }, (_, i) => ({
    segments: ['ring', `node${i}`],
    name: `Node${i}`,
    schema: `Node${i}`,
    tag: 'ring',
    operations: 2,
  }));
  return contract({ title: 'cyclic', paths: allPaths(specs), schemas, tags: ['ring'] });
}
