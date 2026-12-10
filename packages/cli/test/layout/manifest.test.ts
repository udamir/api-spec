import { describe, expect, it } from 'vite-plus/test';
import { MemoryStore } from '../../src/store/index.ts';
import {
  DEFAULT_TAG_PATTERN,
  MANIFEST_SCHEMA,
  defaultManifest,
  effectiveLayout,
  manifestOf,
  parseManifest,
  readManifest,
} from '../../src/layout/index.ts';

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

const FULL = `format: 1
name: cbridge-client
dialect: "3.1"
apiFolder: /api
stripApiPathPrefix: /api/{version}/
sharing: shared
change:
  tagPattern: "^[A-Z]+-\\\\d+$"
layout:
  clonePrefixLength: 40
lint:
  severities: { RV-008: off, IS-011: E }
  exceptions:
    - { rule: SC-011, file: schemas/A.yaml, pointer: /x, reason: legacy, expires: 2027-01-31 }
  credentialHeaderPatterns: [X-Api-Key]
bundle:
  outputs: [render]
  dialect: source
  stampSource: true
  stripExtensions: [x-internal]
package:
  npm: { name: "@cbridge/client-api" }
init:
  input: data/cBridge-client.openapi.yaml
  sourceDialect: "3.1"
`;

describe('parseManifest', () => {
  it('reads every setting', () => {
    const { manifest, findings } = parseManifest(encode(FULL));
    expect(findings).toEqual([]);
    expect(manifest).toEqual({
      format: 1,
      name: 'cbridge-client',
      dialect: '3.1',
      apiFolder: 'api',
      stripApiPathPrefix: '/api/{version}/',
      sharing: 'shared',
      change: { tagPattern: '^[A-Z]+-\\d+$' },
      layout: { clonePrefixLength: 40 },
      lint: {
        severities: { 'RV-008': 'off', 'IS-011': 'E' },
        exceptions: [
          { rule: 'SC-011', file: 'schemas/A.yaml', pointer: '/x', reason: 'legacy', expires: '2027-01-31' },
        ],
        credentialHeaderPatterns: ['X-Api-Key'],
      },
      bundle: { outputs: ['render'], dialect: 'source', stampSource: true, stripExtensions: ['x-internal'] },
      package: { npm: { name: '@cbridge/client-api' } },
      init: { input: 'data/cBridge-client.openapi.yaml', sourceDialect: '3.1' },
    });
  });

  it('fills in defaults', () => {
    const { manifest } = parseManifest(encode('format: 1\nname: payments-api\n'));
    expect(manifest).toEqual(defaultManifest('payments-api'));
    expect(manifest).toMatchObject({
      apiFolder: 'api',
      stripApiPathPrefix: '',
      sharing: 'isolated',
      change: { tagPattern: DEFAULT_TAG_PATTERN },
      layout: { clonePrefixLength: 60 },
      bundle: { outputs: ['render', 'generator'], dialect: 'tree', stampSource: false, stripExtensions: [] },
    });
    expect(defaultManifest().name).toBe('api');
  });

  it('reports unknown keys and invalid values as IN-006 with locations', () => {
    const text = 'format: 2\nname: Bad Name\nextra: 1\nsharing: everything\nbundle:\n  outputs: []\n';
    const { manifest, findings } = parseManifest(encode(text), 'aspec.yaml');
    expect(manifest).toBeUndefined();
    expect(findings.map((finding) => [finding.rule, finding.location.pointer])).toEqual([
      ['IN-006', '/bundle/outputs'],
      ['IN-006', '/extra'],
      ['IN-006', '/format'],
      ['IN-006', '/name'],
      ['IN-006', '/sharing'],
    ]);
    expect(findings[1]?.location).toMatchObject({ file: 'aspec.yaml', range: { startLine: 3 } });
    expect(parseManifest(encode('name: x\n')).findings[0]?.location.pointer).toBe('/format');
  });

  it('refuses reserved endpoint folders and broken tag patterns', () => {
    const { findings } = parseManifest(
      encode('format: 1\nname: a\napiFolder: /schemas/x\nchange: { tagPattern: "(" }\n'),
    );
    expect(findings.map((finding) => finding.location.pointer)).toEqual(['/apiFolder', '/change/tagPattern']);
    expect(parseManifest(encode('format: 1\nname: a\napiFolder: endpoints/\n')).manifest?.apiFolder).toBe('endpoints');
  });

  it('refuses an endpoint folder with . or .. segments or a hidden folder (.git, .aspec)', () => {
    for (const folder of ['/..', '../x', '/a/../..', '.', './api', '.git', '/.aspec/api', 'api/.hidden'])
      expect(
        parseManifest(encode(`format: 1\nname: a\napiFolder: "${folder}"\n`)).findings.map((finding) => finding.rule),
        folder,
      ).toEqual(['IN-006']);
    expect(parseManifest(encode('format: 1\nname: a\napiFolder: /v1.2/api_x-y\n')).manifest?.apiFolder).toBe(
      'v1.2/api_x-y',
    );
  });

  it('passes YAML findings through and refuses non-objects', () => {
    expect(parseManifest(encode('a: [')).findings[0]?.rule).toBe('IN-001');
    expect(parseManifest(encode('- 1\n')).findings.map((finding) => finding.location.pointer)).toEqual(['']);
  });

  it('reads the manifest of a store', async () => {
    const store = new MemoryStore({ 'aspec.yaml': 'format: 1\nname: a\n' });
    expect((await readManifest(store)).manifest?.name).toBe('a');
    const missing = await readManifest(new MemoryStore());
    expect(missing.findings[0]).toMatchObject({ rule: 'RT-002', message: { template: 'file-missing' } });
  });

  it('is robust to values outside the schema', () => {
    const manifest = manifestOf({
      lint: { severities: { 'RV-001': 'loud' }, exceptions: ['x', { rule: 1 }] },
      bundle: { outputs: ['render', 'pdf', 3] },
    });
    expect(manifest.lint).toEqual({
      severities: {},
      exceptions: [{ rule: '', reason: '', expires: '' }],
      credentialHeaderPatterns: [],
    });
    expect(manifest.bundle.outputs).toEqual(['render']);
    expect(MANIFEST_SCHEMA).toMatchObject({ required: ['format', 'name'] });
  });
});

describe('effectiveLayout', () => {
  it('applies flags over the manifest over defaults', () => {
    const manifest = parseManifest(encode(FULL)).manifest;
    expect(effectiveLayout(manifest)).toEqual({
      apiFolder: { value: 'api', source: 'manifest' },
      stripApiPathPrefix: { value: '/api/{version}/', source: 'manifest' },
      sharing: { value: 'shared', source: 'manifest' },
    });
    expect(
      effectiveLayout(manifest, { apiFolder: '/endpoints/', stripApiPathPrefix: '', sharing: 'isolated' }),
    ).toEqual({
      apiFolder: { value: 'endpoints', source: 'flag' },
      stripApiPathPrefix: { value: '', source: 'flag' },
      sharing: { value: 'isolated', source: 'flag' },
    });
    expect(effectiveLayout(undefined)).toEqual({
      apiFolder: { value: 'api', source: 'default' },
      stripApiPathPrefix: { value: '', source: 'default' },
      sharing: { value: 'isolated', source: 'default' },
    });
  });
});
