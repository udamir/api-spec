/**
 * Composition bounds (performance-001, -002, -003): reference graphs whose conjunctions meet the same components along
 * many paths merge in bounded time and memory, deterministically, with each issue once per composition and place.
 * The contracts come from the performance verifier's cyclic generator (`test/support/cyclic.ts`). Time is bounded
 * relative to a calibration workload measured in the same rounds, so a loaded machine or coverage slows both alike.
 */
import { describe, expect, it } from 'vite-plus/test';
import { cyclicContract } from '../support/cyclic.ts';
import { expectTimeRatio } from '../support/timing.ts';
import {
  canonicalJson,
  clone,
  deepEqual,
  getAtPointer,
  isJsonArray,
  isJsonObject,
  type Json,
  type JsonObject,
} from '../../src/util/index.ts';
import { boundedMerge, INLINE_LIMIT, isConjunction, MAX_CONJUNCTIONS } from '../../src/compose/bounded.ts';
import { componentReference, composeFindings, mergeDocument, type MergedDocument } from '../../src/compose/index.ts';
import { collapsed, ISSUE_LIMIT, wholeMerge } from '../../src/compose/merge.ts';
import { fromOpaque, isOpaqueRef, opaqueName, toOpaque } from '../../src/compose/opaque.ts';

const ref = (name: string): JsonObject => ({ $ref: componentReference(name) });

function api(schemas: JsonObject, extra: JsonObject = {}): JsonObject {
  return { openapi: '3.1.0', info: { title: 't', version: '1' }, paths: {}, components: { schemas }, ...extra };
}

/** A fixed workload of the kind merging does (walking, copying, comparing and serializing a contract): the time unit. */
const CALIBRATION_CONTRACT = cyclicContract(['dag', 'allof'], 60);
function calibration(): void {
  for (let run = 0; run < 20; run++) {
    const copy = clone(CALIBRATION_CONTRACT);
    expect(deepEqual(copy, CALIBRATION_CONTRACT) && canonicalJson(copy).length > 0).toBe(true);
  }
}

/**
 * The time bound of one merge, in calibrations: 20 s on the reference machine, where a calibration takes about 28 ms
 * (the largest merges here take about 40 calibrations; before the bounded merge the 16-schema ring ran out of memory).
 */
const BOUND = 700;

/**
 * Runs `run` `runs` times, each within BOUND calibrations (the minimums of interleaved rounds, retried; see
 * `expectTimeRatio`), with the same result every time (the merge is deterministic); that result.
 */
function bounded(label: string, run: () => MergedDocument, runs: number): MergedDocument {
  const results: MergedDocument[] = [];
  expectTimeRatio(label, {
    baseline: calibration,
    subject: () => results.push(run()),
    factor: BOUND,
    rounds: runs,
    warmUp: false,
  });
  const [first, ...rest] = results;
  if (first === undefined) throw new Error(`${label}: not run`);
  for (const other of rest) expect(JSON.stringify(other)).toBe(JSON.stringify(first));
  return first;
}

function schemaOf(merged: { readonly document: JsonObject }, name: string): Json | undefined {
  return getAtPointer(merged.document, `/components/schemas/${name}`);
}

/** Every value in a JSON tree (iterative). */
function* nodes(value: Json): Generator<Json> {
  const stack: Json[] = [value];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    yield next;
    if (isJsonArray(next)) stack.push(...next);
    else if (isJsonObject(next)) stack.push(...Object.values(next));
  }
}

/** A chain `Link<i>.next → Link<i+1>` and a composition whose members' chains run side by side, without conflicts. */
function deepChain(n: number): JsonObject {
  const schemas: Record<string, Json> = {};
  for (let i = 0; i < n; i++)
    schemas[`Link${i}`] = {
      type: 'object',
      properties: { [`p${i % 3}`]: { type: 'string' }, ...(i + 1 < n ? { next: ref(`Link${i + 1}`) } : {}) },
    };
  schemas['Both'] = { allOf: [ref('Link0'), { properties: { next: ref('Link2') } }] };
  return api(schemas);
}

function sameRun(run: () => MergedDocument): MergedDocument {
  const first = run();
  expect(JSON.stringify(run())).toBe(JSON.stringify(first));
  return first;
}

describe('composition bounds (performance-001): reference cycles through allOf', () => {
  it('merges a ring with chords and allOf in bounded time, each issue once, deterministically', () => {
    for (const n of [8, 10, 16]) {
      const merged = bounded(`ring ${n}`, () => mergeDocument(cyclicContract(['ring', 'chord', 'allof'], n)), 2);
      expect(merged.issues.length).toBeLessThanOrEqual(2 * n + 1);
      expect(merged.issues.every((issue) => issue.rule === 'BD-001' || issue.code === 'expansion-budget')).toBe(true);
      expect(JSON.stringify(merged.document).length).toBeLessThan(2_000_000);
    }
  });

  it('stops at the conjunction cap with one BD-003 limit instead of exhausting memory', () => {
    const merged = bounded('ring 60', () => mergeDocument(cyclicContract(['ring', 'chord', 'self', 'allof'], 60)), 1);
    expect(merged.issues.filter((issue) => issue.rule === 'BD-003')).toEqual([
      expect.objectContaining({ template: 'limit', code: 'expansion-budget' }),
    ]);
    expect(MAX_CONJUNCTIONS).toBe(10_000);
  });
});

describe('composition bounds (performance-002): deep acyclic graphs', () => {
  it('merges a valid deep composition with no finding, the same way every time, without overflowing', () => {
    const doc = deepChain(400);
    expect(wholeMerge(doc)).toBeUndefined();
    const merged = sameRun(() => mergeDocument(doc));
    expect(merged.issues).toEqual([]);

    expect(getAtPointer(merged.document, '/components/schemas/Both/allOf')).toBeUndefined();
    expect(getAtPointer(merged.document, '/components/schemas/Both/properties/next/properties/p1')).toEqual({
      type: 'string',
    });
  });

  it('merges a DAG of allOf compositions deterministically with bounded output (nested conjunctions kept by name)', () => {
    for (const n of [30, 50, 60]) {
      const merged = bounded(`dag ${n}`, () => mergeDocument(cyclicContract(['dag', 'allof'], n)), 2);
      expect(JSON.stringify(merged.document).length).toBeLessThan(2_000_000);
    }
    const kept = mergeDocument(cyclicContract(['dag', 'allof'], 60));
    const refsOnly = [...nodes(kept.document)].some(
      (node) =>
        isJsonObject(node) &&
        Array.isArray(node['allOf']) &&
        node['allOf'].length > 1 &&
        node['allOf'].every((member) => isJsonObject(member) && typeof member['$ref'] === 'string'),
    );
    expect(refsOnly).toBe(true);
  });
});

describe('composition bounds (performance-003): issues once per composition and place', () => {
  it('reports a linear number of issues for chains and DAGs of compositions', () => {
    for (const n of [20, 40, 80])
      expect(mergeDocument(cyclicContract(['chain', 'allof'], n)).issues.length).toBeLessThanOrEqual(2 * n);
    for (const n of [10, 20, 30, 45])
      expect(mergeDocument(cyclicContract(['dag', 'allof'], n)).issues.length).toBeLessThanOrEqual(2 * n);
  });

  it('collapses one issue met along several paths below one written place, keeping the shortest pointer', () => {
    const doc = api({ A: { allOf: [{ type: 'string' }] } });
    const issue = { rule: 'BD-001', template: 'unsatisfiable', code: 'unsatisfiable', reason: 'type' } as const;
    const out = collapsed(
      [
        { ...issue, pointer: '/components/schemas/A/properties/x/properties/next/properties/p' },
        { ...issue, pointer: '/components/schemas/A/properties/x/properties/p' },
        { ...issue, pointer: '/components/schemas/A/properties/x/properties/p' },
        { ...issue, pointer: '/components/schemas/A/properties/x/properties/q' },
        { ...issue, pointer: '/components/schemas/A' },
        { ...issue, pointer: '/components/schemas/A' },
        { ...issue, pointer: '/components/schemas/A/allOf/0/x', code: 'other' },
        { ...issue, pointer: '/components/schemas/A/allOf/0/type/x', code: 'other' },
      ],
      doc,
    );
    expect(out.map((item) => [item.pointer, item.code, item.paths])).toEqual([
      ['/components/schemas/A', 'unsatisfiable', undefined],
      ['/components/schemas/A/allOf/0/type/x', 'other', undefined],
      ['/components/schemas/A/allOf/0/x', 'other', undefined],
      ['/components/schemas/A/properties/x/properties/p', 'unsatisfiable', 2],
      ['/components/schemas/A/properties/x/properties/q', 'unsatisfiable', undefined],
    ]);
    const [finding] = composeFindings({ issues: out.slice(3, 4), hierarchies: [], locate: () => undefined });
    expect(finding?.actual).toMatchObject({ pointer: '/components/schemas/A/properties/x/properties/p', paths: 2 });
  });
});

describe('the bounded merge', () => {
  const STRING = { type: 'string', maxLength: 10 };

  it('merges conjunctions with components: allOf members, $ref siblings, both, nested members', () => {
    const doc = api(
      {
        S: STRING,
        O: { type: 'object', properties: { a: ref('S') } },
        Sibling: { $ref: componentReference('S'), maxLength: 3 },
        Both: { $ref: componentReference('S'), allOf: [{ minLength: 1 }], description: 'd' },
        Nested: { allOf: [{ $ref: componentReference('S'), description: 'n' }, { pattern: '^a' }] },
        Props: { allOf: [ref('O'), { properties: { a: { minLength: 2 } } }] },
        Missing: { allOf: [ref('Nope'), { type: 'object' }] },
        Union: { oneOf: [{ type: 'integer' }, { allOf: [ref('S'), { maxLength: 2 }] }, { type: 'boolean' }] },
      },
      { jsonSchemaDialect: 'https://spec.openapis.org/oas/3.1/dialect/base' },
    );
    const merged = boundedMerge(doc);
    expect(schemaOf(merged, 'Sibling')).toEqual({ type: 'string', maxLength: 3 });
    expect(schemaOf(merged, 'Both')).toEqual({ type: 'string', maxLength: 10, minLength: 1, description: 'd' });
    expect(schemaOf(merged, 'Nested')).toEqual({ type: 'string', maxLength: 10, description: 'n', pattern: '^a' });
    expect(getAtPointer(merged.document, '/components/schemas/Props/properties/a')).toEqual({
      type: 'string',
      maxLength: 10,
      minLength: 2,
    });
    expect(merged.issues.map(({ issue }) => issue.code)).toEqual(['broken-ref']);
    expect(schemaOf(merged, 'Missing')).toEqual({ allOf: [ref('Nope'), { type: 'object' }] });
    expect(getAtPointer(merged.document, '/components/schemas/Union/oneOf/1')).toEqual({
      type: 'string',
      maxLength: 2,
    });
    for (const bare of [
      { openapi: '3.1.0', paths: {} },
      { openapi: '3.1.0', paths: {}, components: {} },
    ])
      expect(boundedMerge(bare)).toEqual({ document: bare, issues: [] });
  });

  it('keeps a conjunction that reaches itself as a conjunction of named components (a reference cycle)', () => {
    const doc = api({
      Loop: { allOf: [ref('Loop'), { type: 'object' }] },
      A: { allOf: [ref('B'), { properties: { a: { type: 'string' } } }] },
      B: { allOf: [ref('A'), { properties: { b: { type: 'string' } } }] },
      P: { type: 'object', properties: { next: ref('Q'), x: { type: 'string' } } },
      Q: { type: 'object', properties: { next: ref('P'), y: { type: 'string' } } },
      PQ: { allOf: [ref('P'), ref('Q')] },
      Again: { type: 'object', properties: { pq: { allOf: [ref('P'), ref('Q')] } } },
    });
    const merged = boundedMerge(doc);
    expect(schemaOf(merged, 'Loop')).toEqual({ allOf: [ref('Loop'), { type: 'object' }] });
    expect(JSON.stringify(schemaOf(merged, 'A'))).toContain(componentReference('A'));
    expect(getAtPointer(merged.document, '/components/schemas/PQ/properties/next/properties/next')).toEqual({
      allOf: [ref('P'), ref('Q')],
    });
    expect(getAtPointer(merged.document, '/components/schemas/Again/properties/pq')).toEqual(schemaOf(merged, 'PQ'));
  });

  it('keeps a nested conjunction larger than the inline limit as a conjunction of named components', () => {
    const big: Record<string, Json> = {};
    for (let i = 0; i < INLINE_LIMIT; i++) big[`f${i}`] = { type: 'string' };
    const doc = api({
      Big1: { type: 'object', properties: { ...big, z: { type: 'string' } } },
      Big2: { type: 'object', properties: { ...big, y: { type: 'string' } } },
      Holder1: { type: 'object', properties: { inner: ref('Big1') } },
      Holder2: { type: 'object', properties: { inner: ref('Big2') } },
      Top: { allOf: [ref('Holder1'), ref('Holder2')] },
    });
    expect(getAtPointer(boundedMerge(doc).document, '/components/schemas/Top/properties/inner')).toEqual({
      allOf: [ref('Big1'), ref('Big2')],
    });
  });

  it('stops resolving component conjunctions nested deeper than its bound with one BD-003 limit', () => {
    const schemas: Record<string, Json> = {};
    for (let i = 0; i < 200; i++)
      schemas[`C${i}`] =
        i === 199
          ? { type: 'object' }
          : { allOf: [ref(`C${i + 1}`), { properties: { [`p${i}`]: { type: 'string' } } }] };
    const merged = boundedMerge(api(schemas));
    expect(merged.issues.filter(({ issue }) => issue.category === 'limit').map(({ issue }) => issue.code)).toEqual([
      'expansion-budget',
    ]);
  });
});

describe('opaque references', () => {
  it('makes references to existing components opaque and restores them as written', () => {
    const doc = api(
      { A: { type: 'string' }, B: { properties: { a: ref('A'), x: ref('Nope'), y: { $ref: './file.yaml' } } } },
      {
        paths: {
          '/a': { get: { responses: { '200': { description: 'ok', content: { 'a/b': { schema: ref('A') } } } } } },
        },
      },
    );
    const opaque = toOpaque(doc);
    const a = getAtPointer(opaque.doc, '/components/schemas/B/properties/a');
    expect(isOpaqueRef(a ?? null)).toBe(true);
    expect(isOpaqueRef(getAtPointer(opaque.doc, '/components/schemas/B/properties/x') ?? null)).toBe(false);
    expect(isJsonObject(a) ? opaqueName(a['$ref']) : undefined).toBe('A');
    expect(opaqueName(1)).toBeUndefined();
    expect(fromOpaque(opaque.doc, opaque.refs)).toEqual(doc);
    expect(toOpaque({ openapi: '3.1.0' }).refs.size).toBe(0);
    expect(isConjunction(null)).toBe(false);
    expect(ISSUE_LIMIT).toBe(2_000);
  });
});
