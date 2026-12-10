import { describe, expect, it } from 'vite-plus/test';
import { memoryStore } from '../../support/tree.ts';
import type { Finding } from '../../../src/report/index.ts';
import type { FileStore } from '../../../src/store/index.ts';
import type { Json } from '../../../src/util/index.ts';
import { InitStop } from '../../../src/init/findings.ts';
import { bundleInput } from '../../../src/init/input/bundle.ts';
import { DocumentRefusal, readDocument, type DocumentSource } from '../../../src/init/input/documents.ts';
import { checkLoss, loadInput } from '../../../src/init/input/load.ts';
import { lossDifference, resolveRef, viewOf, type LossSide } from '../../../src/init/input/verify.ts';
import { detectVersion } from '../../../src/init/input/version.ts';

const noFetch = (): Promise<string> => Promise.reject(new Error('offline'));
const fetchText = (url: string): Promise<string> => Promise.resolve(`url: ${url}\n`);

function source(files: Record<string, string>, extra: Partial<DocumentSource> = {}): DocumentSource {
  return { store: memoryStore(files), allowRemote: false, fetchText: noFetch, ...extra };
}

async function stopped(promise: Promise<unknown>): Promise<readonly Finding[]> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof InitStop) return error.findings;
    throw error;
  }
  throw new Error('expected InitStop');
}

function stoppedSync(run: () => unknown): readonly Finding[] {
  try {
    run();
  } catch (error) {
    if (error instanceof InitStop) return error.findings;
    throw error;
  }
  throw new Error('expected InitStop');
}

const rules = (findings: readonly Finding[]): string[] =>
  findings.map((finding) => `${finding.rule} ${finding.message.template}`);

const DOC = 'openapi: 3.1.0\ninfo:\n  title: T\n  version: "1"\npaths: {}\n';

describe('detectVersion', () => {
  const options = { file: 'a.yaml', convert: true, strict: false };

  it('accepts 3.0 and 3.1 and warns about untested patches (an error with strict)', () => {
    expect(detectVersion({ openapi: '3.0.3' }, options)).toEqual({ dialect: '3.0', version: '3.0.3', findings: [] });
    const untested = detectVersion({ openapi: '3.1.7' }, options);
    expect(untested.dialect).toBe('3.1');
    expect(untested.findings.map((finding) => finding.level)).toEqual(['W']);
    expect(detectVersion({ openapi: '3.1.7' }, { ...options, strict: true }).findings[0]?.level).toBe('E');
  });

  it('checks jsonSchemaDialect', () => {
    const base = { openapi: '3.1.0', jsonSchemaDialect: 'https://spec.openapis.org/oas/3.1/dialect/base' };
    expect(detectVersion(base, options).findings).toEqual([]);
    const other = { openapi: '3.1.0', jsonSchemaDialect: 'https://example.com/dialect' };
    expect(rules(detectVersion(other, options).findings)).toEqual(['IN-005 json-schema-dialect']);
    expect(detectVersion(other, { ...options, strict: true }).findings[0]?.level).toBe('E');
  });

  it('names the conversion tool to run first in expected', () => {
    const swagger = stoppedSync(() => detectVersion({ swagger: '2.0' }, options));
    expect(swagger[0]?.expected).toEqual({ tool: 'swagger2openapi', versions: ['3.0', '3.1'] });
    expect(swagger[0]?.message.text).toContain('the tool in expected');
    const one = stoppedSync(() => detectVersion({ swaggerVersion: '1.2' }, options));
    expect(rules(one)).toEqual(['IN-005 swagger-1']);
    expect(one[0]).toMatchObject({ actual: '1.2', expected: { tool: 'api-spec-converter' } });
    const two = stoppedSync(() => detectVersion({ openapi: '2.0' }, options));
    expect(two[0]?.expected).toEqual({ tool: 'swagger2openapi', versions: ['3.0', '3.1'] });
    const other = stoppedSync(() => detectVersion({ info: {} }, options));
    expect(other[0]?.expected).toEqual({ tool: 'api-spec-converter', versions: ['3.0', '3.1'] });
    const future = stoppedSync(() => detectVersion({ openapi: '3.7.0' }, options));
    expect(future[0]?.expected).toEqual({ versions: ['3.0', '3.1'] });
  });

  it('refuses Swagger 2.0, unknown versions, 3.2 and 3.0 with --no-convert', () => {
    expect(rules(stoppedSync(() => detectVersion({ swagger: '2.0' }, options)))).toEqual(['IN-005 swagger-2']);
    expect(rules(stoppedSync(() => detectVersion({ openapi: 4 }, options)))).toEqual(['IN-005 unknown']);
    expect(rules(stoppedSync(() => detectVersion({}, options)))).toEqual(['IN-005 unknown']);
    const v32 = stoppedSync(() => detectVersion({ openapi: '3.2.0' }, options));
    expect(rules(v32)).toEqual(['IT-003 version-3.2']);
    expect(v32[0]?.actual).toBe('3.2.0');
    const noConvert = stoppedSync(() => detectVersion({ openapi: '3.0.1' }, { ...options, convert: false }));
    expect(rules(noConvert)).toEqual(['IN-005 no-convert']);
  });
});

describe('readDocument', () => {
  it('reads local documents strictly and expands aliases of input contracts', async () => {
    const files = { 'a.yaml': 'x: &a\n  y: 1\nz: *a\n200: ok\n', 'bad.yaml': 'a: 1\na: 2\n' };
    const loaded = await readDocument(source(files), 'a.yaml');
    expect(loaded.value).toEqual({ x: { y: 1 }, z: { y: 1 }, '200': 'ok' });
    expect(loaded.findings.every((finding) => finding.level === 'W')).toBe(true);
    const plain = await readDocument(source({ 'p.yaml': 'a: 1\n' }), 'p.yaml');
    expect(plain).toEqual({ value: { a: 1 }, findings: [] });
    await expect(readDocument(source(files), 'bad.yaml')).rejects.toMatchObject({ reason: 'parse' });
  });

  it('shares an aliased node, and refuses an alias bomb or a recursive alias with its alias findings', async () => {
    const shared = await readDocument(source({ 's.yaml': 'a: &a [1, {b: 2}]\nc: *a\nd: [*a, *a]\n' }), 's.yaml');
    expect(shared.value).toEqual({
      a: [1, { b: 2 }],
      c: [1, { b: 2 }],
      d: [
        [1, { b: 2 }],
        [1, { b: 2 }],
      ],
    });
    const levels = Array.from({ length: 24 }, (_item, n) => `l${n + 1}: &l${n + 1} [*l${n}, *l${n}]`);
    const bomb = `l0: &l0 [x]\n${levels.join('\n')}\n`;
    const refused = readDocument(source({ 'b.yaml': bomb }), 'b.yaml');
    await expect(refused).rejects.toMatchObject({ reason: 'parse' });
    const findings = await refused.then(
      () => [],
      (error: unknown) => (error instanceof DocumentRefusal ? error.findings : []),
    );
    expect(findings).toHaveLength(48);
    expect(findings.every((finding) => finding.message.template === 'alias' && finding.level === 'E')).toBe(true);
    const cycle = readDocument(source({ 'r.yaml': 'a: &a\n  b: *a\n' }), 'r.yaml');
    await expect(cycle).rejects.toMatchObject({ reason: 'parse' });
  });

  it('refuses paths outside the boundary, missing files and remote documents without --allow-remote', async () => {
    await expect(readDocument(source({}), '../a.yaml')).rejects.toMatchObject({ reason: 'boundary' });
    await expect(readDocument(source({}), 'a.yaml')).rejects.toMatchObject({ reason: 'missing' });
    await expect(readDocument(source({}), 'https://example.com/a.yaml')).rejects.toMatchObject({ reason: 'remote' });
  });

  it('fetches remote documents with --allow-remote', async () => {
    const remote = await readDocument(source({}, { allowRemote: true, fetchText }), 'https://example.com/a.yaml');
    expect(remote.value).toEqual({ url: 'https://example.com/a.yaml' });
    const failing = readDocument(source({}, { allowRemote: true }), 'https://example.com/a.yaml');
    await expect(failing).rejects.toMatchObject({ reason: 'remote-failed' });
    expect(new DocumentRefusal('missing').findings).toEqual([]);
  });
});

describe('bundleInput', () => {
  it('maps unresolved references to findings at the referring $ref', async () => {
    const entry = {
      openapi: '3.1.0',
      paths: {
        '/a': {
          get: {
            responses: {
              '200': { $ref: 'missing.yaml' },
              '201': { $ref: 'https://example.com/r.yaml' },
              '202': { $ref: 'scalar.yaml' },
              '203': { $ref: 'broken.yaml' },
              '204': { $ref: 'r.yaml#/nope' },
              '205': { $ref: 'r.yaml#/nope' },
            },
          },
        },
      },
    };
    const files = { 'scalar.yaml': 'text\n', 'broken.yaml': 'a: [\n', 'r.yaml': 'ok: {}\n' };
    const result = await bundleInput(source(files), { id: 'entry.yaml', value: entry });
    expect(rules(result.errors).sort()).toEqual([
      'IN-001 syntax',
      'RF-001 remote-refused',
      'RF-002 input-missing',
      'RF-002 input-missing',
      'RF-002 target-missing',
      'RF-002 target-missing',
    ]);
    expect(result.errors.find((finding) => finding.message.template === 'remote-refused')?.location.pointer).toBe(
      '/paths/~1a/get/responses/201',
    );
  });

  it('reports a reference loop without content (RF-006)', async () => {
    const entry = { openapi: '3.1.0', components: { schemas: { A: { $ref: 'loop.yaml#/B' } } } };
    const result = await bundleInput(source({ 'loop.yaml': 'B:\n  $ref: "#/C"\nC:\n  $ref: "#/B"\n' }), {
      id: 'entry.yaml',
      value: entry,
    });
    expect(rules(result.errors)).toContain('RF-006 cycle-without-content');
  });

  it('keeps a single document as it is', async () => {
    const entry = { openapi: '3.1.0', components: { schemas: { A: { $ref: '#/components/schemas/B' }, B: {} } } };
    const result = await bundleInput(source({}), { id: 'entry.yaml', value: entry });
    expect(result.doc).toBe(entry);
    expect(result.provenance.size).toBe(0);
  });
});

describe('loadInput', () => {
  const request = { convert: true, strict: false };

  it('stops on a missing, unparsable or non-object entry and on version problems', async () => {
    expect(rules(await stopped(loadInput({ ...request, source: source({}), entry: 'a.yaml' })))).toEqual([
      'RF-002 input-missing',
    ]);
    const unparsable = source({ 'a.yaml': 'a: [\n' });
    expect(rules(await stopped(loadInput({ ...request, source: unparsable, entry: 'a.yaml' })))).toEqual([
      'IN-001 syntax',
    ]);
    const scalar = source({ 'a.yaml': 'text\n' });
    expect(rules(await stopped(loadInput({ ...request, source: scalar, entry: 'a.yaml' })))).toEqual([
      'IN-005 not-a-document',
    ]);
    const strict = source({ 'a.yaml': DOC.replace('3.1.0', '3.1.9') });
    expect(rules(await stopped(loadInput({ ...request, strict: true, source: strict, entry: 'a.yaml' })))).toEqual([
      'IN-005 untested-patch',
    ]);
    const broken = source({ 'a.yaml': `${DOC}components:\n  schemas:\n    A:\n      $ref: b.yaml\n` });
    expect(rules(await stopped(loadInput({ ...request, source: broken, entry: 'a.yaml' })))).toEqual([
      'RF-002 input-missing',
    ]);
  });

  it('rethrows store failures that are not refusals', async () => {
    const failing: FileStore = {
      kind: 'memory',
      list: () => Promise.resolve([]),
      read: () => Promise.reject(new Error('io')),
    };
    const input = { ...request, source: { store: failing, allowRemote: false, fetchText: noFetch }, entry: 'a.yaml' };
    await expect(loadInput(input)).rejects.toThrow('io');
  });

  it('removes output markers of an aspec bundle and locates pointers', async () => {
    const text = `${DOC}x-aspec-source: abc\ntags:\n  - name: t\n    x-aspec-unchecked: true\n`;
    const loaded = await loadInput({ ...request, source: source({ 'a.yaml': text }), entry: 'a.yaml' });
    expect(loaded.removedMarkers).toEqual(['/x-aspec-source', '/tags/0/x-aspec-unchecked']);
    expect(loaded.doc['x-aspec-source']).toBeUndefined();
    expect(loaded.locate('/paths')).toEqual({ file: 'a.yaml', pointer: '/paths' });
  });

  it('bundles a multi-file input without components and locates hoisted pointers', async () => {
    const files = {
      'a.yaml': DOC.replace('paths: {}', 'paths:\n  /p:\n    $ref: p.yaml'),
      'p.yaml':
        'get:\n  responses:\n    "200":\n      description: ok\n      content:\n        application/json:\n          schema:\n            $ref: s.yaml\n',
      's.yaml': 'type: string\n',
    };
    const loaded = await loadInput({ ...request, source: source(files), entry: 'a.yaml' });
    expect(loaded.files).toEqual(['a.yaml', 'p.yaml', 's.yaml']);
    expect(loaded.locate('/components/schemas/s/type')).toEqual({ file: 's.yaml', pointer: '/type' });
  });
});

function raw(documents: Readonly<Record<string, Json>>): LossSide {
  return { documents: new Map(Object.entries(documents)) };
}

function check(bundled: Json, extra = false): unknown {
  return lossDifference({
    raw: raw({ 'a.yaml': { list: [1, 2], value: 'x', object: { a: 1 } } }),
    entry: 'a.yaml',
    bundled,
    extra: () => extra,
  });
}

describe('the bundler loss check', () => {
  it('follows references on both sides, with siblings and cycles', () => {
    const side = raw({
      'a.yaml': {
        x: { $ref: 'b.yaml#/y' },
        w: { $ref: 'b.yaml#/z', description: 'd' },
        loop: { $ref: '#/loop2' },
        loop2: { $ref: '#/loop' },
      },
      'b.yaml': { y: { type: 'string', self: { $ref: '#/y' } }, z: { type: 'string' } },
    });
    const bundled = {
      x: { type: 'string', self: { $ref: '#/x' } },
      w: { type: 'string', description: 'd' },
      loop: { $ref: '#/loop' },
      loop2: { $ref: '#/loop' },
      hoisted: {},
    };
    expect(
      lossDifference({ raw: side, entry: 'a.yaml', bundled, extra: (_, key) => key === 'hoisted' }),
    ).toBeUndefined();
  });

  it('finds the first difference: values, kinds, array lengths, missing and extra keys', () => {
    expect(check({ list: [1, 2], value: 'y', object: { a: 1 } })).toEqual({
      raw: { doc: 'a.yaml', pointer: '/value' },
      bundled: { doc: '', pointer: '/value' },
    });
    expect(check({ list: [1], value: 'x', object: { a: 1 } })).toMatchObject({ raw: { pointer: '/list' } });
    expect(check({ list: [1, 3], value: 'x', object: { a: 1 } })).toMatchObject({ raw: { pointer: '/list/1' } });
    expect(check({ list: { a: 1 }, value: 'x', object: { a: 1 } })).toMatchObject({ raw: { pointer: '/list' } });
    expect(check({ list: [1, 2], value: 'x' })).toMatchObject({ raw: { pointer: '/object' } });
    expect(check({ list: [1, 2], value: 'x', object: { a: 1 }, more: 1 })).toMatchObject({
      bundled: { pointer: '/more' },
    });
    expect(check({ list: [1, 2], value: 'x', object: { a: 1 }, more: 1 }, true)).toBeUndefined();
  });

  it('treats unresolved references alike and refuses long chains', () => {
    const side = raw({ 'a.yaml': { x: { $ref: 'none.yaml' }, y: { $ref: '#/%zz' } } });
    expect(viewOf(side, { doc: 'a.yaml', pointer: '/x' })).toEqual({ kind: 'unresolved' });
    expect(viewOf(side, { doc: 'a.yaml', pointer: '/y' })).toEqual({ kind: 'unresolved' });
    expect(viewOf(side, { doc: 'a.yaml', pointer: '/x' }, 100)).toEqual({ kind: 'unresolved' });
    const bundled = { x: { $ref: 'none.yaml' }, y: { $ref: 'gone.yaml' } };
    expect(lossDifference({ raw: side, entry: 'a.yaml', bundled, extra: () => false })).toBeUndefined();
    expect(viewOf(raw({}), { doc: 'gone.yaml', pointer: '' })).toEqual({ kind: 'leaf', value: null });
  });

  it('resolves references against local folders and URLs', () => {
    const side = raw({
      'dir/b.yaml': { v: 1 },
      'https://h.test/x/c.yaml': { v: 2 },
      'https://h.test/y.yaml': { v: 3 },
    });
    expect(resolveRef(side, { doc: 'dir/a.yaml', pointer: '' }, 'b.yaml#/v')).toEqual({
      doc: 'dir/b.yaml',
      pointer: '/v',
    });
    expect(resolveRef(side, { doc: 'https://h.test/x/a.yaml', pointer: '' }, 'c.yaml')).toEqual({
      doc: 'https://h.test/x/c.yaml',
      pointer: '',
    });
    expect(resolveRef(side, { doc: 'a.yaml', pointer: '' }, 'https://h.test/y.yaml')).toEqual({
      doc: 'https://h.test/y.yaml',
      pointer: '',
    });
  });

  it('stops init with RF-006 when the bundle lost content', () => {
    const entry = { openapi: '3.1.0', a: 1 };
    const bundled = {
      doc: { openapi: '3.1.0', a: 2 },
      documents: new Map<string, Json>([
        ['e.yaml', entry],
        ['b.yaml', {}],
      ]),
      provenance: new Map(),
      findings: [],
      errors: [],
    };
    expect(rules(stoppedSync(() => checkLoss('e.yaml', entry, bundled)))).toEqual(['RF-006 bundle-loss']);
    expect(checkLoss('e.yaml', entry, { ...bundled, doc: entry })).toBeUndefined();
  });

  it('accepts hoisted components next to the entry components', () => {
    const entry = { components: { schemas: { A: { type: 'string' } } } };
    const bundled = { components: { schemas: { A: { type: 'string' }, B: { type: 'integer' } }, responses: {} } };
    const input = {
      doc: bundled,
      documents: new Map<string, Json>([
        ['e.yaml', entry],
        ['b.yaml', {}],
      ]),
      provenance: new Map([['/components/schemas/B', { file: 'b.yaml', pointer: '' }]]),
      findings: [],
      errors: [],
    };
    expect(checkLoss('e.yaml', entry, input)).toBeUndefined();
  });
});
