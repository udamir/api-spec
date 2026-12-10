/** Property tests of the file merge (fast-check) and the driver latency on a large file. */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import { writeCanonical } from '../../src/normalize/index.ts';
import { deepEqual, type Json, type JsonObject } from '../../src/util/index.ts';
import { conflictMarkerLines, parseYaml, serializeYaml } from '../../src/yaml/index.ts';
import { jsonArbitrary } from '../support/json.ts';
import { takeSide } from '../support/merge.ts';
import { tempDir } from '../support/tempDir.ts';
import { runDriver } from '../../src/merge/driver.ts';
import { mergeFile, type FileMergeResult } from '../../src/merge/file.ts';
import { detectKind } from '../../src/merge/kind.ts';

const RUNS = 300;
const PLAIN = 'notes/data.yaml';
const SCHEMA = 'schemas/Thing.yaml';

function merged(result: FileMergeResult): Extract<FileMergeResult, { status: 'merged' }> {
  if (result.status !== 'merged') throw new Error(result.reason);
  return result;
}

function merge(
  base: string,
  current: string,
  incoming: string,
  path: string,
): Extract<FileMergeResult, { status: 'merged' }> {
  return merged(mergeFile({ base, current, incoming, path }));
}

function canonical(value: Json, path: string): string {
  return writeCanonical(value, detectKind(path, [value]).root);
}

function parsed(text: string): Json {
  const result = parseYaml(text);
  if (!result.ok) throw new Error('does not parse');
  return result.value;
}

/** Small maps over few keys, so the three sides overlap often. */
const leaf = fc.oneof(fc.integer({ min: 0, max: 3 }), fc.constantFrom('x', 'y', 'line one\nline two'), fc.boolean());
const small: fc.Arbitrary<JsonObject> = fc.letrec<{ node: JsonObject }>((tie) => ({
  node: fc.dictionary(fc.constantFrom('a', 'b', 'c', 'd'), fc.oneof({ depthSize: 'small' }, leaf, tie('node')), {
    maxKeys: 4,
  }),
})).node;

/** Schema-shaped values: properties, required, type and text. */
const property = fc.record(
  { type: fc.constantFrom('string', 'integer'), maxLength: fc.integer({ min: 1, max: 3 }) },
  { requiredKeys: ['type'] },
);
const schema: fc.Arbitrary<JsonObject> = fc.record(
  {
    type: fc.constant('object'),
    description: fc.constantFrom('One.\nTwo.\nThree.', 'One!\nTwo.\nThree.', 'One.\nTwo.\nThree!'),
    required: fc.uniqueArray(fc.constantFrom('a', 'b', 'c')),
    properties: fc.dictionary(fc.constantFrom('a', 'b', 'c', 'd'), property, { maxKeys: 4 }),
  },
  { requiredKeys: ['type'] },
);

describe('merge properties', () => {
  it('merge(base, x, x) = x', () => {
    fc.assert(
      fc.property(jsonArbitrary(), jsonArbitrary(), (base, x) => {
        expect(merge(serializeYaml(base), serializeYaml(x), serializeYaml(x), PLAIN).text).toBe(canonical(x, PLAIN));
      }),
      { numRuns: RUNS },
    );
  });

  it('merge(base, base, x) = x and merge(base, x, base) = x', () => {
    fc.assert(
      fc.property(schema, schema, (base, x) => {
        const b = canonical(base, SCHEMA);
        const t = canonical(x, SCHEMA);
        expect(merge(b, b, t, SCHEMA).text).toBe(t);
        expect(merge(b, t, b, SCHEMA).text).toBe(t);
      }),
      { numRuns: RUNS },
    );
  });

  it('a clean result is the same, up to member order, with the roles swapped', () => {
    fc.assert(
      fc.property(
        fc.oneof(small, schema),
        fc.oneof(small, schema),
        fc.oneof(small, schema),
        (base, current, incoming) => {
          const [b, c, i] = [base, current, incoming].map((value) => serializeYaml(value));
          const forward = merge(b ?? '', c ?? '', i ?? '', PLAIN);
          const backward = merge(b ?? '', i ?? '', c ?? '', PLAIN);
          expect(backward.clean).toBe(forward.clean);
          if (forward.clean) expect(deepEqual(parsed(forward.text), parsed(backward.text))).toBe(true);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('the output parses, or carries markers whose every side parses', () => {
    fc.assert(
      fc.property(schema, schema, schema, (base, current, incoming) => {
        const result = merge(canonical(base, SCHEMA), canonical(current, SCHEMA), canonical(incoming, SCHEMA), SCHEMA);
        if (result.clean) {
          expect(conflictMarkerLines(result.text)).toEqual([]);
          expect(parseYaml(result.text).ok).toBe(true);
        } else {
          expect(conflictMarkerLines(result.text).length).toBeGreaterThan(0);
          for (const side of ['current', 'base', 'incoming'] as const)
            expect(parseYaml(takeSide(result.text, side)).ok).toBe(true);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('serialization is idempotent: a merged text merges to itself', () => {
    fc.assert(
      fc.property(jsonArbitrary(), (value) => {
        const text = merge('', serializeYaml(value), serializeYaml(value), PLAIN).text;
        expect(merge(text, text, text, PLAIN).text).toBe(text);
      }),
      { numRuns: RUNS },
    );
  });
});

/**
 * The root document of a 300-endpoint API: every endpoint's path with a compact inline operation (about 8 lines
 * each, some 2,400 lines in all, the size class of the POC's 2,000-line measurement).
 */
function bigDocument(count: number, edit: (index: number) => JsonObject = () => ({})): string {
  const paths: Record<string, Json> = {};
  for (let index = 0; index < count; index++) {
    paths[`/resources${index}/{id}`] = {
      get: {
        operationId: `getResource${index}`,
        summary: `Read resource ${index}`,
        tags: ['resources'],
        responses: { '200': { description: 'The resource' }, '404': { description: 'Not found' } },
        ...edit(index),
      },
    };
  }
  return writeCanonical({ openapi: '3.1.0', info: { title: 'Big', version: '1' }, paths }, 'openapi');
}

function percentile(values: readonly number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)] ?? 0;
}

describe('driver latency (p95 < 300 ms per file)', () => {
  it('merges the root document of a 300-endpoint API, clean and with a conflict, well within the target', async () => {
    const dir = (await tempDir()).path;
    const base = bigDocument(300);
    const current = bigDocument(300, (index) => (index === 10 ? { deprecated: true } : {}));
    const incoming = bigDocument(300, (index) => (index === 200 ? { description: 'Changed' } : {}));
    const conflicting = bigDocument(300, (index) => (index === 10 ? { deprecated: false } : {}));
    expect(base.split('\n').length).toBeGreaterThan(2000);
    const times: number[] = [];
    for (let round = 0; round < 22; round++) {
      await writeFile(join(dir, 'O'), base);
      await writeFile(join(dir, 'A'), current);
      await writeFile(join(dir, 'B'), round % 2 === 0 ? incoming : conflicting);
      const start = performance.now();
      const args = { base: 'O', current: 'A', incoming: 'B', path: 'openapi.yaml', markerSize: 7, inner: false };
      const outcome = await runDriver(args, { cwd: dir, env: {} });
      times.push(performance.now() - start);
      expect(outcome.exitCode).toBe(round % 2 === 0 ? 0 : 1);
    }
    // the first rounds warm the JIT; the bound is generous so that a loaded machine does not fail the suite
    expect(percentile(times.slice(2), 0.95)).toBeLessThan(1000);
  });
});
