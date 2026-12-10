import { describe, expect, it } from 'vite-plus/test';
import { createRuleRegistry } from '../../src/report/index.ts';
import {
  RV_RULES,
  referenceVersion,
  relativeReference,
  resolveReference,
  setVersionFragment,
  splitReference,
  splitVersionPointer,
  stripVersionFragment,
} from '../../src/revision/index.ts';

function problem(ref: string) {
  return resolveReference('schemas/A.yaml', ref);
}

describe('resolveReference', () => {
  it('resolves relative references with versions and named entries', () => {
    expect(resolveReference('api/orders/getOrder.yaml', '../../schemas/Order.yaml#/v1.0')).toEqual({
      ok: true,
      file: 'schemas/Order.yaml',
      pointer: '/v1.0',
      version: 'v1.0',
      rest: '',
    });
    expect(resolveReference('api/orders/getOrder.yaml', '../../examples/Error.yaml#/v1.0/BadRequest')).toMatchObject({
      file: 'examples/Error.yaml',
      version: 'v1.0',
      rest: '/BadRequest',
    });
    expect(resolveReference('schemas/Order.yaml', './Money.yaml')).toEqual({
      ok: true,
      file: 'schemas/Money.yaml',
      pointer: '',
      rest: '',
    });
    expect(
      resolveReference('api/a/x.yaml', './_examples/x.yaml#/response-404:application~1json/NotFound'),
    ).toMatchObject({
      file: 'api/a/_examples/x.yaml',
      rest: '/response-404:application~1json/NotFound',
    });
    expect(resolveReference('openapi.yaml', 'api/orders/getOrder.yaml')).toMatchObject({
      file: 'api/orders/getOrder.yaml',
    });
    expect(resolveReference('schemas/A.yaml', 'Interval%2520type.yaml#/v1.0/a%20b')).toMatchObject({
      file: 'schemas/Interval%20type.yaml',
      pointer: '/v1.0/a b',
    });
  });

  it('refuses references that are not relative file references', () => {
    expect(problem('#/components/schemas/A')).toEqual({ ok: false, problem: 'same-file' });
    expect(problem('https://x/a.yaml')).toEqual({ ok: false, problem: 'remote' });
    expect(problem('/abs/a.yaml')).toEqual({ ok: false, problem: 'absolute' });
    expect(problem('../../a.yaml')).toEqual({ ok: false, problem: 'outside-root' });
    expect(problem('a//b.yaml')).toEqual({ ok: false, problem: 'malformed' });
    expect(problem('a%2Fb.yaml')).toEqual({ ok: false, problem: 'malformed' });
    expect(problem('%E0.yaml')).toEqual({ ok: false, problem: 'malformed' });
    expect(problem('..')).toEqual({ ok: false, problem: 'malformed' });
    expect(problem('a.yaml#v1.0')).toEqual({ ok: false, problem: 'malformed' });
    expect(problem('a.yaml#%E0')).toEqual({ ok: false, problem: 'malformed' });
  });
});

describe('relativeReference', () => {
  it('writes the shortest relative path', () => {
    expect(relativeReference('api/orders/getOrder.yaml', 'schemas/Order.yaml', '/v1.0')).toBe(
      '../../schemas/Order.yaml#/v1.0',
    );
    expect(relativeReference('schemas/Order.yaml', 'schemas/Money.yaml')).toBe('./Money.yaml');
    expect(relativeReference('schemas/Order.yaml', 'types/OrderId.yaml', '/v1.0')).toBe('../types/OrderId.yaml#/v1.0');
    expect(relativeReference('openapi.yaml', 'api/a/b.yaml')).toBe('./api/a/b.yaml');
    expect(relativeReference('api/a/b.yaml', 'api/a/_examples/b.yaml', '/r/a b')).toBe('./_examples/b.yaml#/r/a%20b');
    expect(relativeReference('schemas/A.yaml', 'schemas/A%20B.yaml')).toBe('./A%2520B.yaml');
    expect(relativeReference('a/b/c.yaml', 'a/d.yaml')).toBe('../d.yaml');
  });

  it('round-trips through resolveReference', () => {
    for (const [from, to] of [
      ['api/x/y/z.yaml', 'types/T.yaml'],
      ['schemas/a/b.yaml', 'schemas/c.yaml'],
      ['openapi.yaml', 'schemas/N%C3%A9.yaml'],
    ] as const)
      expect(resolveReference(from, relativeReference(from, to))).toMatchObject({ ok: true, file: to });
  });
});

describe('version fragments', () => {
  it('reads, strips and sets versions', () => {
    expect(splitReference('a.yaml')).toEqual({ path: 'a.yaml', fragment: undefined });
    expect(splitReference('a.yaml#/x')).toEqual({ path: 'a.yaml', fragment: '/x' });
    expect(splitVersionPointer('/v2.1/A')).toEqual({ version: 'v2.1', rest: '/A' });
    expect(splitVersionPointer('/A')).toEqual({ rest: '/A' });
    expect(splitVersionPointer('')).toEqual({ rest: '' });
    expect(splitVersionPointer('bad')).toEqual({ rest: 'bad' });
    expect(referenceVersion('a.yaml#/v1.2')).toBe('v1.2');
    expect(referenceVersion('a.yaml')).toBeUndefined();
    expect(referenceVersion('a.yaml#%E0')).toBeUndefined();
    expect(stripVersionFragment('a.yaml#/v1.2')).toBe('a.yaml');
    expect(stripVersionFragment('a.yaml#/v1.2/Not%20Found')).toBe('a.yaml#/Not%20Found');
    expect(stripVersionFragment('a.yaml#/A')).toBe('a.yaml#/A');
    expect(stripVersionFragment('a.yaml')).toBe('a.yaml');
    expect(stripVersionFragment('a.yaml#%E0')).toBe('a.yaml#%E0');
    expect(setVersionFragment('a.yaml', 'v1.0')).toBe('a.yaml#/v1.0');
    expect(setVersionFragment('a.yaml#/v1.0/E', 'v1.1')).toBe('a.yaml#/v1.1/E');
    expect(setVersionFragment('a.yaml#/E', 'v2.0')).toBe('a.yaml#/v2.0/E');
    expect(setVersionFragment('a.yaml#%E0', 'v2.0')).toBe('a.yaml#/v2.0%25E0');
  });

  it('defines the RV family once', () => {
    const registry = createRuleRegistry(RV_RULES);
    expect(registry.select('RV').map((rule) => rule.id)).toHaveLength(20);
    expect(registry.require('RV-020').condition).toBe('conflicts');
  });
});
