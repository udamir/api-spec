import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { upgradeDoc, type UpgradeResult } from '../../src/split/upgrade.ts';
import { makeFinding } from '../../src/report/types.ts';
import { availableCorpus } from '../../test/corpus/corpus.ts';
import { measure, note, POC_ROOT, REPO_ROOT } from '../lib.ts';
import { expectRoundTrip, plannedOf, split, tf } from '../E-05/splitHelpers.ts';

const E = 'E-12';
const fx = (n: string) => join(POC_ROOT, 'E-12', 'fixtures', n);
const up = (n: string) => upgradeDoc(parse(readFileSync(fx(n), 'utf8')));
const at = (u: UpgradeResult, p: string) => p.split('/').slice(1).map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~')).reduce<unknown>((v, s) => (v as Record<string, unknown>)?.[s], u.doc);
const defects: Record<string, number> = {};
const record = (u: UpgradeResult) => { for (const [k, v] of Object.entries(u.crossCheck.defects)) defects[k] = (defects[k] ?? 0) + v.count; measure(E, 'openapiFormatDefects', defects); };

describe('E-12 upgrade conversions (3.0 → 3.1)', () => {
  it('TC-E12-01 nullable: true with type: string becomes type [string, "null"]', async () => {
    const u = await up('tc01-nullable-type.yaml');
    record(u);
    expect(at(u, '/components/schemas/Person/properties/nickname')).toEqual({ type: ['string', 'null'] });
    expect(at(u, '/components/schemas/Person/properties/age')).toEqual({ type: 'integer' });
    expect(u.conversions.find((c) => c.conversion === 'nullable-type')).toMatchObject({ before: '/components/schemas/Person/properties/nickname/nullable', after: '/components/schemas/Person/properties/nickname/type', engine: 'openapi-format' });
    // openapi-format also rewrites `nullable: false` into a one-element type array; apicli keeps the plain type
    expect(u.crossCheck.defects['type-array-without-null']?.count).toBe(1);
    await expectRoundTrip(await split(fx('tc01-nullable-type.yaml'), { upgrade: true }), E);
  });

  it('TC-E12-02 nullable with enum adds null to the values', async () => {
    const u = await up('tc02-nullable-enum.yaml');
    record(u);
    expect(at(u, '/components/schemas/Color')).toEqual({ type: ['string', 'null'], enum: ['red', 'green', null] });
    expect(u.conversions.find((c) => c.conversion === 'nullable-enum')).toMatchObject({ engine: 'apicli', defect: 'null not added to enum' });
    const r = await split(fx('tc02-nullable-enum.yaml'), { upgrade: true });
    expect(tf(r, 'shared/enums/Color.yaml').value).toEqual({ type: ['string', 'null'], enum: ['red', 'green', null] });
    await expectRoundTrip(r, E);
  });

  it('TC-E12-03 nullable next to $ref, allOf, oneOf, anyOf becomes anyOf [<original>, {type: "null"}]', async () => {
    const u = await up('tc03-nullable-composition.yaml');
    record(u);
    const p = '/components/schemas/Holder/properties';
    expect(at(u, `${p}/byRef`)).toEqual({ anyOf: [{ $ref: '#/components/schemas/Address' }, { type: 'null' }] });
    expect(at(u, `${p}/byAllOf`)).toEqual({ anyOf: [{ allOf: [{ $ref: '#/components/schemas/Address' }] }, { type: 'null' }] });
    expect(at(u, `${p}/byOneOf`)).toEqual({ anyOf: [{ oneOf: [{ $ref: '#/components/schemas/Address' }, { type: 'string' }] }, { type: 'null' }] });
    expect(at(u, `${p}/byAnyOf`)).toEqual({ anyOf: [{ anyOf: [{ $ref: '#/components/schemas/Address' }, { type: 'integer' }] }, { type: 'null' }] });
    expect(u.mapPointer(`${p}/byRef/anyOf/0/$ref`)).toBe(`${p}/byRef/$ref`);
    expect(u.mapPointer(`${p}/byRef/anyOf/1`)).toBe(`${p}/byRef/nullable`);
    expect(u.conversions.filter((c) => c.conversion === 'nullable-anyof').map((c) => c.defect)).toEqual([
      'nullable dropped (value no longer accepts null)', 'nullable dropped (value no longer accepts null)',
      'appends {type: null} to the existing composition', 'appends {type: null} to the existing composition',
    ]);
    await expectRoundTrip(await split(fx('tc03-nullable-composition.yaml'), { upgrade: true }), E);
  });

  it('TC-E12-04 boolean exclusiveMinimum/exclusiveMaximum become the numeric forms', async () => {
    const u = await up('tc04-exclusive-bounds.yaml');
    record(u);
    expect(at(u, '/paths/~1a/get/parameters/0/schema')).toEqual({ type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 10 });
    expect(at(u, '/paths/~1a/get/parameters/1/schema')).toEqual({ type: 'integer', minimum: 1, maximum: 5 });
    expect(u.conversions.filter((c) => c.conversion.startsWith('exclusive')).every((c) => c.engine === 'openapi-format')).toBe(true);
    await expectRoundTrip(await split(fx('tc04-exclusive-bounds.yaml'), { upgrade: true }), E);
  });

  it('TC-E12-05 schema example becomes examples: [value]', async () => {
    const u = await up('tc05-schema-example.yaml');
    record(u);
    expect(at(u, '/components/schemas/Pet')).toEqual({ type: 'object', properties: { name: { type: 'string', examples: ['Rex'] } }, examples: [{ name: 'Rex' }] });
    expect(u.mapPointer('/components/schemas/Pet/examples/0')).toBe('/components/schemas/Pet/example');
    const r = await split(fx('tc05-schema-example.yaml'), { upgrade: true });
    // the local schema's examples become bindings (EX-001 scope)
    expect(tf(r, 'operations/getA/schemas/Pet.yaml').value['x-apispectree-examples']).toEqual(['../examples/schema-Pet.1.yaml']);
    await expectRoundTrip(r, E);
  });

  it('TC-E12-06 media-type and parameter example are kept', async () => {
    const u = await up('tc06-media-example.yaml');
    record(u);
    expect(at(u, '/paths/~1a/get/responses/200/content/application~1json/example')).toEqual({ n: 1 });
    expect(at(u, '/paths/~1a/get/parameters/0/example')).toBe('shoes');
    expect(u.conversions.map((c) => c.conversion)).toEqual(['openapi-version']);
    await expectRoundTrip(await split(fx('tc06-media-example.yaml'), { upgrade: true }), E);
  });

  it('TC-E12-07 format binary / byte in bodies become contentMediaType / contentEncoding: base64', async () => {
    const u = await up('tc07-binary-formats.yaml');
    record(u);
    const mp = '/paths/~1upload/post/requestBody/content/multipart~1form-data/schema/properties';
    expect(at(u, `${mp}/file`)).toEqual({ type: 'string', contentMediaType: 'image/png' });
    expect(at(u, `${mp}/thumbnail`)).toEqual({ type: 'string', contentEncoding: 'base64' });
    expect(at(u, '/paths/~1upload/post/responses/200/content/application~1pdf/schema')).toEqual({ type: 'string', contentMediaType: 'application/pdf' });
    expect(at(u, '/paths/~1raw/put/requestBody/content/application~1octet-stream/schema')).toEqual({ type: 'string', contentMediaType: 'application/octet-stream' });
    // parameters are not bodies: format byte stays
    expect(at(u, '/paths/~1raw/put/parameters/0/schema')).toEqual({ type: 'string', format: 'byte' });
    expect(u.crossCheck.defects['media-type-emptied']?.examples).toEqual(['/paths/~1raw/put/requestBody/content/application~1octet-stream']);
    await expectRoundTrip(await split(fx('tc07-binary-formats.yaml'), { upgrade: true }), E);
  });

  it('TC-E12-08 x-webhooks becomes webhooks and openapi is updated', async () => {
    const u = await up('tc08-x-webhooks.yaml');
    record(u);
    expect(u.doc.openapi).toBe('3.1.0');
    expect(u.doc['x-webhooks']).toBeUndefined();
    expect(Object.keys(u.doc.webhooks as object)).toEqual(['newPet']);
    expect(u.mapPointer('/webhooks/newPet/post/responses')).toBe('/x-webhooks/newPet/post/responses');
    const r = await split(fx('tc08-x-webhooks.yaml'), { upgrade: true });
    expect(tf(r, 'operations/onNewPet/operation.yaml').value['x-apispectree-webhook']).toBe('POST newPet');
    expect(tf(r, 'openapi.yaml').value.openapi).toBe('3.1.0');
    await expectRoundTrip(r, E);
  });

  it('TC-E12-09 a finding on each converted node points to the original 3.0 file and line', async () => {
    const r = await split(fx('tc09-locations.yaml'), { upgrade: true });
    expect(r.stopped).toBeUndefined();
    const conv = plannedOf(r, 'upgrade');
    const lines = Object.fromEntries(conv.map((c) => {
      const f = makeFinding({ rule: 'SC-006', level: 'I', file: '<input>', pointer: c.after.pointer, template: 'converted', text: `converted ${c.conversion}` });
      const loc = r.locate(f.location.pointer!);
      expect(loc?.file).toBe('in/openapi.yaml');
      return [`${c.conversion} ${c.after.pointer.split('/').slice(-2).join('/')}`, loc?.line];
    }));
    expect(lines).toEqual({
      'openapi-version /openapi': 1,
      'nullable-type name/type': 22,
      'nullable-type kind/type': 25,
      'nullable-enum kind/enum': 26,
      'nullable-anyof owner/anyOf': 29,
      'exclusive-minimum weight/exclusiveMinimum': 33,
      'schema-example label/examples': 37,
    });
    for (const c of conv) expect(c.before.file).toBe('in/openapi.yaml');
    await expectRoundTrip(r, E);
  });

  it('TC-E12-10 3.0 input without --upgrade is rejected', async () => {
    const r = await split(fx('tc01-nullable-type.yaml'));
    expect(r.stopped?.rule).toBe('IN-005');
    expect(r.findings[0]!.remediation.action).toContain('--upgrade');
  });

  it('TC-E12-11 Swagger 2.0 input is rejected with the conversion hint', async () => {
    const r = await split(fx('tc11-swagger.yaml'), { upgrade: true });
    expect(r.stopped?.rule).toBe('IN-005');
    expect(r.findings[0]!.message.text).toContain('swagger2openapi');
  });

  it('TC-E12-11 openapi-format context-blindness probe (fallback evaluation)', async () => {
    const u = await up('tc12-openapi-format-defects.yaml');
    record(u);
    expect(Object.keys(u.crossCheck.defects).sort()).toEqual(['enum-to-const', 'opaque-value-rewritten', 'schema-map-keys-rewritten']);
    // apicli's own result keeps data values and property names
    expect(at(u, '/paths/~1a/get/responses/200/content/application~1json/example')).toEqual({ type: 'string', example: 'not-a-schema' });
    expect(Object.keys(at(u, '/components/schemas/Probe/properties') as object)).toEqual(['type', 'example', 'mode']);
    expect(at(u, '/components/schemas/Probe/default')).toEqual({ type: 'string', nullable: true });
    note(E, 'openapi-format 1.33.7 `openapiConvertVersion` evaluated as the base of `--upgrade`: correct for nullable+type, exclusive bounds, schema example, x-webhooks; wrong or lossy for nullable next to $ref/allOf (nullable silently dropped), nullable+enum (null not added), nullable+oneOf (appends {type: null}, which breaks oneOf when a member also accepts null), format binary/byte outside multipart (kept), application/octet-stream request bodies (schema removed), one-value enums (rewritten to const, which also changes the enum shape used by IS-003), `nullable: false` (one-element type array); and its traversal is not context-aware, so it rewrites example values, `default` values and `properties` maps whose property names are `type` and `example`. Fallback applied (task fallback "own implementation of any conversion openapi-format gets wrong"): apicli converts with the context tables and runs openapi-format on a deep copy only as a cross-check; agreement is recorded per conversion (engine attribution), differences as defects.');
  });

  it('TC-E12-12 upgrade of Stripe and Kubernetes corpus inputs followed by the round-trip gate', async () => {
    const avail = availableCorpus().map((e) => e.id);
    const results: Record<string, unknown> = {};
    for (const id of ['kubernetes-apps-v1', 'stripe']) {
      if (!avail.includes(id)) { note(E, `TC-E12-12: ${id} not in the corpus cache`); continue; }
      const p = spawnSync(process.execPath, ['--max-old-space-size=14000', '--import', 'tsx', join(POC_ROOT, 'E-05', 'corpusRun.ts'), id, '--fast-gate'], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 26, timeout: 90 * 60_000 });
      const last = (p.stdout ?? '').trim().split('\n').pop() ?? '';
      let s: Record<string, unknown>;
      try { s = JSON.parse(last); } catch { note(E, `TC-E12-12: ${id} failed: exit ${p.status} signal ${p.signal} ${String(p.stderr).slice(-400)}`); results[id] = { failed: true }; continue; }
      results[id] = { upgradeConversions: s.upgradeConversions, files: s.files, gate: s.gate, planningMs: s.planningMs };
      const gerr = (s.gate as { error?: string } | null)?.error;
      if (gerr) note(E, `TC-E12-12: ${id} upgraded and split (${s.files} files, ${Math.round((s.treeBytes as number) / 1e6)} MB, ${s.upgradeConversions} upgrade conversions, ${s.upgradeRefSiblingWarnings} RF-005) but the round-trip gate could not run: ${gerr}. The gate's tree input (compareInputFromTree) clones the assembled document through JSON.stringify, which exceeds V8's maximum string length for a full-copy Stripe tree; the model would have to stream or hash-cons the assembled document per operation (Track A2 scale issue, and an argument for decision 39).`);
      expect(s.stopped).toBeNull();
      expect((s.gate as { ok: boolean } | null)?.ok).toBe(true);
    }
    measure(E, 'corpusUpgradeGate', results);
    expect(Object.values(results).filter((x) => (x as { failed?: boolean }).failed)).toEqual([]);
  }, 4 * 3600_000);
});
