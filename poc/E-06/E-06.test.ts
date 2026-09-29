import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { buildGraph } from '../../src/graph/graph.ts';
import { runSplitGate } from '../../src/split/split.ts';
import { note, POC_ROOT } from '../lib.ts';
import { expectRoundTrip, gateAvailable, has, plannedOf, split, tf, treeFiles } from '../E-05/splitHelpers.ts';
import type { SplitResult } from '../../src/split/types.ts';

const E = 'E-06';
const fx = (n: string) => join(POC_ROOT, 'E-06', 'fixtures', n);

async function gateGap(r: SplitResult, tc: string, explain: string): Promise<void> {
  if (!(await gateAvailable())) return;
  const g = await runSplitGate(r);
  if (!g?.ok) note(E, `${tc} gate gap (Track A2): ${explain} Difference: ${JSON.stringify(g?.differences[0])}`);
  expect(g?.differences).toEqual([]);
}

describe('E-06 pointer promotion, extraction and reference rewriting', () => {
  it('TC-E06-01 self-recursive schema using $ref "#" references its own file', async () => {
    const r = await split(fx('tc01-self-ref'));
    expect(tf(r, 'operations/getTree/schemas/TreeNode.yaml').value).toEqual({ type: 'object', properties: { label: { type: 'string' }, children: { type: 'array', items: { $ref: './TreeNode.yaml' } } } });
    await expectRoundTrip(r, E);
  });

  it('TC-E06-02 $defs at depth 1 and 3 become local schema files named by position; $defs is gone', async () => {
    const r = await split(fx('tc02-defs.yaml'));
    const order = tf(r, 'operations/createOrder/schemas/Order.yaml');
    expect(order.text).not.toContain('$defs');
    expect(order.value).toMatchObject({ properties: { lines: { items: { $ref: './OrderLine.yaml' } }, shipping: { properties: { address: { properties: { geo: { $ref: './OrderShippingAddressGeo.yaml' } } } } } } });
    expect(tf(r, 'operations/createOrder/schemas/OrderLine.yaml').value).toEqual({ type: 'object', properties: { sku: { type: 'string' }, qty: { type: 'integer' } } });
    expect(has(r, 'operations/createOrder/schemas/OrderShippingAddressGeo.yaml')).toBe(true);
    expect(plannedOf(r, 'promotion').map((p) => [p.source.pointer, p.name])).toEqual([
      ['/components/schemas/Order/$defs/Line', 'OrderLine'],
      ['/components/schemas/Order/properties/shipping/properties/address/$defs/Geo', 'OrderShippingAddressGeo'],
    ]);
    await expectRoundTrip(r, E, { gate: false });
  });

  it('TC-E06-02 round-trip gate accepts the removed $defs block', async () => {
    const r = await split(fx('tc02-defs.yaml'));
    await gateGap(r, 'TC-E06-02', 'the effective model keeps the `$defs` keyword of a schema, so promoting every entry to a file (HLD §2.6 local subschemas) differs at /components/schemas/<X>/$defs. `$defs` has no validation effect; the model should drop it after resolving references into it.');
  });

  it('TC-E06-03 #/components/schemas/Order/properties/status referenced from 2 operations: a local schema in each, named by position', async () => {
    const r = await split(fx('tc03-property-pointer.yaml'));
    expect(tf(r, 'operations/getOrderStatus/operation.yaml').text).toContain('$ref: ./schemas/GetOrderStatusOrderStatus.yaml');
    expect(tf(r, 'operations/putOrderStatus/operation.yaml').text).toContain('$ref: ./schemas/PutOrderStatusOrderStatus.yaml');
    expect(tf(r, 'operations/putOrderStatus/schemas/PutOrderStatusOrderStatus.yaml').links).toEqual([{ kind: 'copy-of', target: '../../getOrderStatus/schemas/GetOrderStatusOrderStatus.yaml' }]);
    // the owner keeps its inline node
    expect(tf(r, 'operations/getOrder/schemas/Order.yaml').value).toMatchObject({ properties: { status: { type: 'object' } } });
    expect(plannedOf(r, 'promotion').map((p) => p.name)).toEqual(['GetOrderStatusOrderStatus', 'PutOrderStatusOrderStatus']);
    await expectRoundTrip(r, E);
  });

  it('TC-E06-04 pointer into another operation\'s inline response schema: promoted in owner and referrer, referrer linked copy-of to the owner', async () => {
    const r = await split(fx('tc04-operation-pointer.yaml'));
    expect(tf(r, 'operations/getUser/operation.yaml').text).toContain('$ref: ./schemas/GetUserResponse.yaml');
    expect(tf(r, 'operations/listUsers/operation.yaml').value).toMatchObject({ responses: { '200': { content: { 'application/json': { schema: { type: 'array', items: { $ref: './schemas/ListUsersGetUserResponse.yaml' } } } } } } });
    expect(tf(r, 'operations/listUsers/schemas/ListUsersGetUserResponse.yaml').links).toEqual([{ kind: 'copy-of', target: '../../getUser/schemas/GetUserResponse.yaml' }]);
    expect(tf(r, 'operations/getUser/schemas/GetUserResponse.yaml').links).toEqual([{ kind: 'copy', target: '../../listUsers/schemas/ListUsersGetUserResponse.yaml' }]);
    await expectRoundTrip(r, E);
  });

  it('TC-E06-05 the same with --extract-inline off: manual finding, split stops', async () => {
    const r = await split(fx('tc04-operation-pointer.yaml'), { extractInline: 'off' });
    expect(r.stopped?.rule).toBe('TR-006');
    const f = r.findings.find((x) => x.rule === 'TR-006')!;
    expect(f.remediation.fixability).toBe('manual');
    expect(f.location.pointer).toBe('/paths/~1users~1{id}/get/responses/200/content/application~1json/schema');
    expect(r.files.size).toBe(0);
  });

  it('TC-E06-06 inline object above the GR-003 threshold with --extract-inline objects is extracted to a local file with a planned extraction', async () => {
    const r = await split(fx('tc06-large-inline.yaml'), { extractInline: 'objects' });
    expect(tf(r, 'operations/getProfile/operation.yaml').text).toContain('$ref: ./schemas/GetProfileResponse.yaml');
    expect(Object.keys((tf(r, 'operations/getProfile/schemas/GetProfileResponse.yaml').value.properties as object))).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'small']);
    expect(plannedOf(r, 'extraction')).toEqual([{ type: 'extraction', source: { file: '<input>', pointer: '/paths/~1profile/get/responses/200/content/application~1json/schema' }, name: 'GetProfileResponse', file: 'api/operations/getProfile/schemas/GetProfileResponse.yaml' }]);
    await expectRoundTrip(r, E);
  });

  it('TC-E06-07 inline object below the threshold is not extracted', async () => {
    const r = await split(fx('tc06-large-inline.yaml'), { extractInline: 'objects' });
    expect(tf(r, 'operations/getProfile/schemas/GetProfileResponse.yaml').value).toMatchObject({ properties: { small: { type: 'object', properties: { x: { type: 'string' } } } } });
    expect(treeFiles(r, 'operations/getProfile/schemas/')).toEqual(['operations/getProfile/schemas/GetProfileResponse.yaml']);
    const all = await split(fx('tc06-large-inline.yaml'), { extractInline: 'all' });
    expect(treeFiles(all, 'operations/getProfile/schemas/').sort()).toEqual(['operations/getProfile/schemas/GetProfileResponse.yaml', 'operations/getProfile/schemas/GetProfileResponseSmall.yaml']);
    const off = await split(fx('tc06-large-inline.yaml'), { extractInline: 'off' });
    expect(treeFiles(off, 'operations/getProfile/schemas/')).toEqual([]);
    await expectRoundTrip(all, E);
  });

  it('TC-E06-08 extraction precondition failure (node referenced by pointer elsewhere): not extracted, manual finding', async () => {
    const r = await split(fx('tc08-precondition.yaml'), { extractInline: 'objects' });
    expect(tf(r, 'operations/getOrder/schemas/Order.yaml').value).toMatchObject({ properties: { shipping: { type: 'object' } } });
    const f = r.findings.find((x) => x.rule === 'GR-003')!;
    expect(f).toMatchObject({ level: 'W', location: { file: 'api/operations/getOrder/schemas/Order.yaml', pointer: '/properties/shipping' }, remediation: { fixability: 'manual' } });
    expect(plannedOf(r, 'extraction')).toEqual([]);
    expect(has(r, 'operations/getShipping/schemas/OrderShipping.yaml')).toBe(true);
    await expectRoundTrip(r, E);
  });

  it('TC-E06-09 media-type examples map with 2 entries: two example files and $refs in operation.yaml', async () => {
    const r = await split(fx('tc09-examples.yaml'));
    expect(treeFiles(r, 'operations/listPets/examples/').sort()).toEqual([
      'operations/listPets/examples/param-query-limit.small.yaml',
      'operations/listPets/examples/response-200.application-json.empty.yaml',
      'operations/listPets/examples/response-200.application-json.two.yaml',
    ]);
    const op = tf(r, 'operations/listPets/operation.yaml').value as { responses: Record<string, { content: Record<string, { examples?: unknown }> }> };
    expect(op.responses['200']!.content['application/json']!.examples).toEqual({ empty: { $ref: './examples/response-200.application-json.empty.yaml' }, two: { $ref: './examples/response-200.application-json.two.yaml' } });
    expect(tf(r, 'operations/listPets/examples/response-200.application-json.two.yaml').value).toEqual({ summary: 'Two pets', value: ['cat', 'dog'] });
    await expectRoundTrip(r, E);
  });

  it('TC-E06-10 media-type singular example stays inline (decision 2)', async () => {
    const r = await split(fx('tc09-examples.yaml'));
    const op = tf(r, 'operations/listPets/operation.yaml').value as { parameters: { example?: unknown }[]; responses: Record<string, { content: Record<string, { example?: unknown }> }> };
    expect(op.responses['200']!.content['text/plain']!.example).toBe('cat, dog');
    expect(op.parameters[0]!.example).toBe(10);
  });

  it('TC-E06-11 local schema examples [a, b]: two example files and x-apispectree-examples in order', async () => {
    const r = await split(fx('tc11-schema-examples.yaml'));
    const pet = tf(r, 'operations/listPets/schemas/Pet.yaml').value;
    expect(pet.examples).toBeUndefined();
    expect(pet['x-apispectree-examples']).toEqual(['../examples/schema-Pet.1.yaml', '../examples/schema-Pet.2.yaml']);
    expect(tf(r, 'operations/listPets/examples/schema-Pet.1.yaml').value).toEqual({ value: { name: 'Rex', kind: 'dog' } });
    expect(tf(r, 'operations/listPets/examples/schema-Pet.2.yaml').value).toEqual({ value: { name: 'Tom', kind: 'cat' } });
    await expectRoundTrip(r, E);
  });

  it('TC-E06-12 shared enum and export keep examples inline', async () => {
    const r = await split(fx('tc11-schema-examples.yaml'));
    expect(tf(r, 'shared/enums/Kind.yaml').value.examples).toEqual(['dog']);
    expect(tf(r, 'exports/Archived.yaml').value.examples).toEqual([{ at: '2020-01-01' }]);
  });

  it('TC-E06-13 every reference in every produced tree is a relative whole-file reference, TR-006 clean, and resolves', async () => {
    const dirs = ['E-05', 'E-06'].map((d) => join(POC_ROOT, d, 'fixtures'));
    const inputs = dirs.flatMap((d) => readdirSync(d).map((n) => join(d, n)));
    let check: ((tree: Awaited<ReturnType<typeof loadTree>>) => Promise<{ findings: { rule: string }[] }>) | undefined;
    try { const m = await import('../../src/lint/check.ts'); check = (t) => m.runCheck(t) as never; } catch { note(E, 'TC-E06-13: src/lint/check.ts not available; TR-006 checked through the reference graph only'); }
    let refs = 0;
    const otherRules = new Map<string, number>();
    for (const p of inputs) {
      const r = await split(p, p.includes('tc15') ? { keepShared: ['Address'] } : p.includes('tc14-unused') ? { dropUnused: true } : {});
      if (r.stopped) continue;
      const tree = await loadTree(new MemoryStore(Object.fromEntries(r.files)));
      expect(tree.findings).toEqual([]);
      const g = buildGraph(tree);
      for (const e of g.edges) {
        if (!['schema-ref', 'discriminator-mapping', 'example-ref', 'example-binding', 'other-ref'].includes(e.kind)) continue;
        refs++;
        expect({ p, raw: e.raw, err: e.error }).toEqual({ p, raw: e.raw, err: undefined });
        expect(e.raw.includes('#')).toBe(false);
        expect(/^\.\.?\//.test(e.raw)).toBe(true);
        expect(tree.file(e.to!)).toBeDefined();
      }
      if (check) {
        const res = await check(tree);
        expect(res.findings.filter((f) => f.rule === 'TR-006')).toEqual([]);
        for (const f of res.findings) otherRules.set(f.rule, (otherRules.get(f.rule) ?? 0) + 1);
      }
    }
    expect(refs).toBeGreaterThan(100);
    if (otherRules.size) note(E, `TC-E06-13: check on the ${inputs.length} fixture trees reported (other than TR-006): ${JSON.stringify(Object.fromEntries([...otherRules].sort()))}`);
  });

  it('TC-E06-14 discriminator mapping values after promotion are relative file references', async () => {
    const r = await split(fx('tc14-mapping-defs.yaml'));
    expect(tf(r, 'operations/createShape/schemas/Shape.yaml').value).toEqual({
      discriminator: { propertyName: 'kind', mapping: { circle: './ShapeCircle.yaml', square: './ShapeSquare.yaml' } },
      oneOf: [{ $ref: './ShapeCircle.yaml' }, { $ref: './ShapeSquare.yaml' }],
    });
    await expectRoundTrip(r, E, { gate: false });
  });

  it('TC-E06-14 round-trip gate keeps the discriminator facts after $defs promotion', async () => {
    const r = await split(fx('tc14-mapping-defs.yaml'));
    await gateGap(r, 'TC-E06-14', 'the discriminator owner hash includes the `$defs` block, so the fact differs although values and selected structures are equal (same root cause as TC-E06-02).');
  });
});
