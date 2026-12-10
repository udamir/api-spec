import { describe, expect, it } from 'vite-plus/test';
import {
  appendEndpointVersion,
  contentPointer,
  currentEndpointVersion,
  endpointVersionsJson,
  filePointer,
  isModelShape,
  parseEndpointVersions,
  unwrapModel,
  wrapModel,
} from '../../src/revision/index.ts';

const MODEL = {
  'v1.1': { type: 'object', properties: { id: { type: 'string' } } },
  migrations: {
    'v1.0': { tag: 'BASELINE', note: 'Import' },
    'v1.1': { tag: 'LB-1', file: 'schemas/A.yaml', add: [{ path: '/properties/id', value: { type: 'string' } }] },
  },
};

describe('model files', () => {
  it('unwraps the current version and wraps it back', () => {
    const result = unwrapModel(MODEL);
    if (!result.ok) throw new Error(result.problem);
    expect(result.problems).toEqual([]);
    expect(result.model.version).toBe('v1.1');
    expect(result.model.content).toEqual(MODEL['v1.1']);
    expect(result.model.history).toHaveLength(2);
    expect(wrapModel(result.model)).toEqual(MODEL);
    expect(Object.keys(wrapModel(result.model))).toEqual(['v1.1', 'migrations']);
  });

  it('reports a current version that is not the last history entry', () => {
    const result = unwrapModel({ 'v1.2': {}, migrations: MODEL.migrations });
    expect(result).toMatchObject({ ok: true, problems: [{ pointer: '/v1.2', code: 'history-sequence' }] });
  });

  it('refuses values that are not model files', () => {
    expect(unwrapModel('x')).toEqual({ ok: false, problem: 'not-object' });
    expect(unwrapModel({ type: 'object' })).toEqual({ ok: false, problem: 'no-version' });
    expect(unwrapModel({ 'v1.0': {}, 'v1.1': {}, migrations: {} })).toEqual({ ok: false, problem: 'several-versions' });
    expect(unwrapModel({ 'v1.0': {} })).toEqual({ ok: false, problem: 'no-history' });
    expect(unwrapModel({ 'v1.0': {}, migrations: {}, extra: 1 })).toEqual({ ok: false, problem: 'extra-keys' });
    expect(isModelShape(MODEL)).toBe(true);
    expect(isModelShape({ type: 'object' })).toBe(false);
    expect(isModelShape(['v1.0'])).toBe(false);
  });

  it('maps content pointers to file pointers', () => {
    const model = { version: 'v2.0' };
    expect(contentPointer(model, '/v2.0/properties/x')).toBe('/properties/x');
    expect(contentPointer(model, '/v2.0')).toBe('');
    expect(contentPointer(model, '/migrations/v2.0')).toBeUndefined();
    expect(contentPointer(model, '/v2.01')).toBeUndefined();
    expect(filePointer(model, '/properties/x')).toBe('/v2.0/properties/x');
    expect(filePointer(model, '')).toBe('/v2.0');
  });
});

describe('endpoint versions', () => {
  it('parses, extends and writes the version map', () => {
    const { versions, problems } = parseEndpointVersions({ 'v1.1': 'LB-1', 'v1.0': 'BASELINE' });
    expect(problems).toEqual([]);
    expect(versions).toEqual([
      { version: 'v1.0', tag: 'BASELINE' },
      { version: 'v1.1', tag: 'LB-1' },
    ]);
    expect(currentEndpointVersion(versions)).toBe('v1.1');
    const next = appendEndpointVersion(versions, 'LB-2');
    expect(endpointVersionsJson(next)).toEqual({ 'v1.0': 'BASELINE', 'v1.1': 'LB-1', 'v1.2': 'LB-2' });
    expect(appendEndpointVersion([], 'LB-3')).toEqual([{ version: 'v1.0', tag: 'LB-3' }]);
    expect(currentEndpointVersion([])).toBeUndefined();
  });

  it('reports malformed maps and sequences', () => {
    expect(parseEndpointVersions(undefined).problems).toEqual([
      { pointer: '/x-aspec-versions', code: 'missing-field' },
    ]);
    expect(parseEndpointVersions([], '/v').problems).toEqual([{ pointer: '/v', code: 'not-object' }]);
    expect(parseEndpointVersions({ 'v1.1': 'A', 'v2.0': 'B', x: 'C', 'v3.0': '', 'v4.0': 1 }, '/v').problems).toEqual([
      { pointer: '/v/v1.1', code: 'first-version' },
      { pointer: '/v/v2.0', code: 'history-sequence' },
      { pointer: '/v/v3.0', code: 'bad-type' },
      { pointer: '/v/v4.0', code: 'bad-type' },
      { pointer: '/v/x', code: 'bad-version-key' },
    ]);
  });
});
