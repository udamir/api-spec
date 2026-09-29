import { describe, it, expect } from 'vitest';
import { MemoryStore, BoundaryError, resolveRelative, FsStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { buildGraph, reach, sccs } from '../../src/graph/graph.ts';
import { buildLinkGraph } from '../../src/layout/linkGraph.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';
import { tempDir, rmDir } from '../lib.ts';
import { mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';

const rules = (t: Awaited<ReturnType<typeof loadTree>>) => t.findings.map((f) => f.rule).sort();
const op = (route: string, extra: object = {}) => serializeValue({ 'x-apispectree-route': route, responses: { '200': { description: 'ok' } }, ...extra }, 'Operation');
const schema = (v: object) => serializeValue(v, 'Schema');
function withFiles(extra: Record<string, string>, remove: string[] = []) {
  const files = { ...sampleTreeFiles(), ...extra };
  for (const r of remove) delete files[r];
  return new MemoryStore(files);
}

describe('E-04 tree inventory and reference graph', () => {
  it('TC-E04-00 sample tree loads without findings', async () => {
    const t = await loadTree(new MemoryStore(sampleTreeFiles()));
    expect(t.findings).toEqual([]);
    expect([...t.operations.keys()].sort()).toEqual(['onOrderCreated', 'v1CreateOrder', 'v1GetOrder', 'v1ListOrders']);
    expect(t.schemas.size).toBeGreaterThan(15);
  });
  it('TC-E04-01 unknown entries give TR-001', async () => {
    const t = await loadTree(withFiles({ 'api/operations/v1GetOrder/notes.yaml': 'a: 1\n', 'api/shared/models/X.yaml': 'type: object\n' }));
    expect(t.findings.filter((f) => f.rule === 'TR-001').map((f) => f.location.file).sort()).toEqual(['api/operations/v1GetOrder/notes.yaml', 'api/shared/models/X.yaml']);
  });
  it('TC-E04-02 kind mismatch gives TR-002', async () => {
    const t = await loadTree(withFiles({ 'api/operations/vX/operation.yaml': schema({ type: 'object', properties: {} }) }));
    expect(rules(t)).toContain('TR-002');
  });
  it('TC-E04-03 non-canonical names and .yml give TR-003', async () => {
    const t = await loadTree(withFiles({ 'api/operations/v%2aX/operation.yaml': op('GET /x'), 'api/shared/enums/Foo.yml': 'type: string\n' }));
    expect(t.findings.filter((f) => f.rule === 'TR-003').length).toBe(2);
  });
  it('TC-E04-04 case collisions give TR-004', async () => {
    const t = await loadTree(withFiles({ 'api/operations/V1GetOrder/operation.yaml': op('GET /api/v2/x') }));
    expect(rules(t)).toContain('TR-004');
  });
  it('TC-E04-05 folder without operation.yaml gives TR-008', async () => {
    const t = await loadTree(withFiles({ 'api/operations/vEmpty/schemas/VEmptyThing.yaml': schema({ type: 'string' }) }));
    expect(rules(t)).toContain('TR-008');
  });
  it('TC-E04-06 equivalent route templates give TR-010', async () => {
    const t = await loadTree(withFiles({ 'api/operations/vDup/operation.yaml': op('GET /api/v1/orders/{id}') }));
    expect(rules(t)).toContain('TR-010');
  });
  it('TC-E04-07 operationId field equal gives N, different gives E (TR-012)', async () => {
    const t1 = await loadTree(withFiles({ 'api/operations/vA/operation.yaml': op('GET /a', { operationId: 'vA' }) }));
    const f1 = t1.findings.find((f) => f.rule === 'TR-012')!;
    expect(f1.level).toBe('N');
    expect(f1.remediation.patch).toEqual([{ op: 'remove', path: '/operationId' }]);
    const t2 = await loadTree(withFiles({ 'api/operations/vA/operation.yaml': op('GET /a', { operationId: 'other' }) }));
    expect(t2.findings.find((f) => f.rule === 'TR-012')!.level).toBe('E');
  });
  it('TC-E04-08 duplicate schema names give TR-013', async () => {
    const t = await loadTree(withFiles({ 'api/operations/v1ListOrders/schemas/Uuid.yaml': schema({ type: 'string' }) }));
    expect(rules(t)).toContain('TR-013');
  });
  it('TC-E04-09 over-budget path gives TR-015', async () => {
    const long = 'v' + 'x'.repeat(125);
    const t = await loadTree(withFiles({ [`api/operations/${long}/operation.yaml`]: op('GET /long') }));
    expect(rules(t)).toContain('TR-015');
  });
  it('TC-E04-10 every edge kind resolves with its use context', async () => {
    const t = await loadTree(new MemoryStore(sampleTreeFiles()));
    const g = buildGraph(t);
    const kinds = new Set(g.edges.map((e) => e.kind));
    for (const k of ['schema-ref', 'discriminator-mapping', 'example-ref', 'security-requirement', 'link-operation']) expect(kinds.has(k as never)).toBe(true);
    expect(g.edges.filter((e) => e.error).map((e) => e.raw)).toEqual([]);
    const req = g.edges.find((e) => e.from.endsWith('v1CreateOrder/operation.yaml') && e.raw === './schemas/V1CreateOrderRequest.yaml')!;
    expect(req.context).toMatchObject({ operationId: 'v1CreateOrder', direction: 'request', mediaType: 'application/json' });
    const def = g.edges.find((e) => e.from.endsWith('v1CreateOrder/operation.yaml') && e.pointer.startsWith('/responses/default/'))!;
    expect(def.context.statusClass).toBe('error');
    const link = g.edges.find((e) => e.kind === 'link-operation')!;
    expect(link.to).toBe('api/operations/v1GetOrder/operation.yaml');
  });
  it('TC-E04-11 boundary violations are refused before any read', () => {
    for (const ref of ['../../../../etc/passwd', '/abs/path.yaml', 'file:///x', '..\\x.yaml', 'https://example.com/x.yaml']) {
      expect(() => resolveRelative('api/operations/a/operation.yaml', ref, 'api')).toThrow(BoundaryError);
    }
  });
  it('TC-E04-12 fragment references are not resolved', async () => {
    const t = await loadTree(withFiles({ 'api/operations/v1GetOrder/schemas/V1GetOrderResponse.yaml': schema({ type: 'object', properties: { a: { $ref: './V1GetOrderCustomer.yaml#/properties/name' }, b: { $ref: '#/components/schemas/X' } } }) }));
    const g = buildGraph(t);
    const bad = g.edges.filter((e) => e.error === 'fragment');
    expect(bad.length).toBe(2);
    expect(bad.every((e) => e.to === undefined)).toBe(true);
  });
  it('TC-E04-13 SCCs and closure', () => {
    const succ: Record<string, string[]> = { A: ['B'], B: ['A'], C: ['A'] };
    const comps = sccs(Object.keys(succ), (n) => succ[n] ?? []);
    expect(comps.find((c) => c.includes('A'))).toEqual(['A', 'B']);
  });
  it('TC-E04-14 symlinks in the tree are refused', async () => {
    const d = tempDir();
    try {
      mkdirSync(join(d, 'api/shared/enums'), { recursive: true });
      writeFileSync(join(d, 'target.yaml'), 'type: string\n');
      symlinkSync(join(d, 'target.yaml'), join(d, 'api/shared/enums/Link.yaml'));
      const s = new FsStore(d);
      const files = await s.list('api');
      expect(files).toEqual([]);
      expect(s.symlinks).toEqual(['api/shared/enums/Link.yaml']);
    } finally { rmDir(d); }
  });
  it('TC-E04-15 reachability and link graph on the sample tree', async () => {
    const t = await loadTree(new MemoryStore(sampleTreeFiles()));
    const r = reach(t, buildGraph(t));
    expect([...(r.get('api/shared/errors/FieldError.yaml') ?? [])].every((k) => k.endsWith(':error'))).toBe(true);
    expect([...(r.get('api/shared/errors/Error.yaml') ?? [])].sort()).toEqual(['v1CreateOrder:error', 'v1GetOrder:error', 'v1ListOrders:error']);
    expect(r.get('api/operations/v1CreateOrder/schemas/V1CreateOrderStatusEvent.yaml')).toEqual(new Set(['v1CreateOrder:callback-request']));
    const lg = buildLinkGraph(t);
    expect(lg.problems).toEqual([]);
    expect(lg.groups.get('api/operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml')!.members).toHaveLength(2);
  });
});
