import { describe, it, expect, afterAll } from 'vitest';
import fc from 'fast-check';
import { mergeFile, diffValues, type MergeFileResult } from '../../src/merge/engine.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { parseYaml, toValue } from '../../src/yaml/parse.ts';
import { orderValue } from '../../src/normalize/order.ts';
import { rootContextForKind } from '../../src/oas/context.ts';
import { classify } from '../../src/layout/tree.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';
import { clone, isPlainObject } from '../../src/util/canon.ts';
import { measure, note } from '../lib.ts';

const S = (v: unknown, links: { kind: 'copy-of' | 'copy' | 'derived-from' | 'derived'; target: string }[] = []) => serializeValue(v, 'Schema', { links });
const O = (v: unknown) => serializeValue(v, 'Operation');
const merge = (b: unknown, c: unknown, i: unknown, kind = 'local-schema'): MergeFileResult => {
  const ser = kind === 'operation' ? O : (v: unknown) => S(v);
  return mergeFile(b === undefined ? undefined : ser(b), ser(c), ser(i), kind, { file: 'api/f.yaml' });
};
const valueOf = (text: string) => toValue(parseYaml(text));
const rules = (r: MergeFileResult) => r.conflicts.map((c) => c.rule);
const events = (r: MergeFileResult) => r.events.map((e) => `${e.kind}:${e.detail?.split(' ')[0]}:${e.identityPath}`);

const person = { type: 'object', required: ['a'], properties: { a: { type: 'string', maxLength: 5 }, b: { type: 'integer' }, c: { type: 'boolean' } } };

describe('E-18 semantic three-way merge engine', () => {
  it('TC-E18-01 only one side changed a node: taken', () => {
    const cur = clone(person); cur.properties.a.maxLength = 10;
    const r = merge(person, cur, person);
    expect(r.clean).toBe(true);
    expect(r.text).toBe(S(cur));
  });

  it('TC-E18-02 both made the same change: taken once', () => {
    const cur = clone(person); (cur.properties.a as Record<string, unknown>).format = 'email';
    const r = merge(person, cur, clone(cur));
    expect(r.clean).toBe(true);
    expect(r.text).toBe(S(cur));
    expect(r.events).toEqual([]);
  });

  it('TC-E18-03 different new properties in one schema: both, each at its authored position', () => {
    const cur = { ...person, properties: { a: person.properties.a, x: { type: 'string' }, b: person.properties.b, c: person.properties.c } };
    const inc = { ...person, properties: { a: person.properties.a, b: person.properties.b, y: { type: 'number' }, c: person.properties.c } };
    const r = merge(person, cur, inc);
    expect(r.clean).toBe(true);
    expect(Object.keys((valueOf(r.text) as { properties: object }).properties)).toEqual(['a', 'x', 'b', 'y', 'c']);
    expect(r.events.filter((e) => e.detail === 'insertions-at-same-position')).toEqual([]);
  });

  it('TC-E18-04 two new properties at the same position: current first, then incoming; MG-011', () => {
    const cur = { ...person, properties: { a: person.properties.a, x: { type: 'string' }, b: person.properties.b, c: person.properties.c } };
    const inc = { ...person, properties: { a: person.properties.a, y: { type: 'number' }, b: person.properties.b, c: person.properties.c } };
    const r = merge(person, cur, inc);
    expect(r.clean).toBe(true);
    expect(Object.keys((valueOf(r.text) as { properties: object }).properties)).toEqual(['a', 'x', 'y', 'b', 'c']);
    const ev = r.events.find((e) => e.detail === 'insertions-at-same-position')!;
    expect(ev.rule).toBe('MG-011');
    expect(ev.identityPath).toBe('properties');
    expect(ev.values).toEqual({ current: { x: { type: 'string' } }, incoming: { y: { type: 'number' } } });
  });

  const op = {
    'x-apispectree-route': 'GET /api/v1/orders',
    parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } }, { name: 'X-Tenant-Id', in: 'header', schema: { type: 'string' } }],
    responses: { '200': { description: 'ok' } },
  };

  it('TC-E18-05 different new responses and parameters: both, canonical order', () => {
    const cur = clone(op); cur.parameters.push({ name: 'after', in: 'query', schema: { type: 'string' } } as never); (cur.responses as Record<string, unknown>)['404'] = { description: 'not found' };
    const inc = clone(op); inc.parameters.push({ name: 'before', in: 'query', schema: { type: 'string' } } as never); (inc.responses as Record<string, unknown>)['400'] = { description: 'bad' };
    const r = merge(op, cur, inc, 'operation');
    expect(r.clean).toBe(true);
    const v = valueOf(r.text) as typeof op;
    expect(v.parameters.map((p) => `${p.in}:${p.name}`)).toEqual(['query:after', 'query:before', 'query:limit', 'header:X-Tenant-Id']);
    expect(Object.keys(v.responses)).toEqual(['200', '400', '404']);
    expect(r.text).toBe(O(v));
  });

  it('TC-E18-06 same key added with equal content: once', () => {
    const add = (o: typeof person) => { const x = clone(o); (x.properties as Record<string, unknown>).z = { type: 'string', format: 'date' }; return x; };
    const r = merge(person, add(person), add(person));
    expect(r.clean).toBe(true);
    expect(r.text).toBe(S(add(person)));
  });

  it('TC-E18-07 same key added with different content: MG-003 on the whole node, no union', () => {
    const cur = clone(person); (cur.properties as Record<string, unknown>).z = { type: 'string', maxLength: 3 };
    const inc = clone(person); (inc.properties as Record<string, unknown>).z = { type: 'integer', minimum: 0 };
    const r = merge(person, cur, inc);
    expect(rules(r)).toEqual(['MG-003']);
    const c = r.conflicts[0]!;
    expect(c.identityPath).toBe('properties/z');
    expect(c.values).toEqual({ current: { type: 'string', maxLength: 3 }, incoming: { type: 'integer', minimum: 0 } });
    // current side of the markers is the complete current node, never a union
    expect(r.variants!.current).toBe(S(cur));
    expect(r.variants!.incoming).toBe(S(inc));
  });

  it('TC-E18-08 same scalar replaced differently: MG-001', () => {
    const cur = clone(person); cur.properties.a.maxLength = 10;
    const inc = clone(person); inc.properties.a.maxLength = 20;
    const r = merge(person, cur, inc);
    expect(rules(r)).toEqual(['MG-001']);
    expect(r.conflicts[0]!.identityPath).toBe('properties/a/maxLength');
    expect(r.conflicts[0]!.values).toEqual({ base: 5, current: 10, incoming: 20 });
  });

  it('TC-E18-09 node removed on one side, edited inside on the other: MG-002', () => {
    const cur = clone(person); delete (cur.properties as Record<string, unknown>).b;
    const inc = clone(person); (inc.properties.b as Record<string, unknown>).minimum = 0;
    const r = merge(person, cur, inc);
    expect(rules(r)).toEqual(['MG-002']);
    expect(r.conflicts[0]!.identityPath).toBe('properties/b');
    expect(r.conflicts[0]!.values).toEqual({ base: { type: 'integer' }, incoming: { type: 'integer', minimum: 0 } });
  });

  const desc = 'Line one.\nLine two.\nLine three.\nLine four.\nLine five.';
  it('TC-E18-10 both edited description, non-overlapping lines: clean diff3, MG-011', () => {
    const b = { ...person, description: desc };
    const c = { ...person, description: desc.replace('Line one.', 'Line one (current).') };
    const i = { ...person, description: desc.replace('Line five.', 'Line five (incoming).') };
    const r = merge(b, c, i);
    expect(r.clean).toBe(true);
    expect((valueOf(r.text) as { description: string }).description).toBe('Line one (current).\nLine two.\nLine three.\nLine four.\nLine five (incoming).');
    expect(events(r)).toContain('auto:text-diff3:description');
    expect(r.events.find((e) => e.detail === 'text-diff3')!.rule).toBe('MG-011');
  });

  it('TC-E18-11 both edited the same description line: MG-007', () => {
    const b = { ...person, description: desc };
    const r = merge(b, { ...person, description: desc.replace('Line three.', 'Three (c).') }, { ...person, description: desc.replace('Line three.', 'Three (i).') });
    expect(rules(r)).toEqual(['MG-007']);
    expect(r.conflicts[0]!.identityPath).toBe('description');
    expect(r.conflicts[0]!.validTakes).toContain('both');
  });

  it('TC-E18-12 comments: diff3 on the same node; comment of a removed node is removed with it', () => {
    const base = 'type: object\nproperties:\n  a:\n    type: string\n  # b note 1\n  # b note 2\n  # b note 3\n  b:\n    type: integer\n  # c note\n  c:\n    type: boolean\n';
    const cur = base.replace('# b note 1', '# b note ONE');
    const inc = base.replace('# b note 3', '# b note THREE');
    const r = mergeFile(base, cur, inc, 'local-schema');
    expect(r.clean).toBe(true);
    expect(r.text).toContain('# b note ONE\n  # b note 2\n  # b note THREE\n  b:');
    // c removed on current, its comment edited on incoming → removed with the node
    const cur2 = 'type: object\nproperties:\n  a:\n    type: string\n  # b note 1\n  # b note 2\n  # b note 3\n  b:\n    type: integer\n';
    const inc2 = base.replace('# c note', '# c note edited');
    const r2 = mergeFile(base, cur2, inc2, 'local-schema');
    expect(r2.clean).toBe(true);
    expect(r2.text).not.toContain('c note');
    expect(r2.text).toBe(cur2);
  });

  it('TC-E18-13 enum insertions at different positions; at the same position current first, MG-011', () => {
    const b = { type: 'string', enum: ['a', 'b', 'c'] };
    const r1 = merge(b, { type: 'string', enum: ['a', 'x', 'b', 'c'] }, { type: 'string', enum: ['a', 'b', 'c', 'y'] }, 'shared-enum');
    expect(r1.clean).toBe(true);
    expect((valueOf(r1.text) as { enum: string[] }).enum).toEqual(['a', 'x', 'b', 'c', 'y']);
    const r2 = merge(b, { type: 'string', enum: ['a', 'x', 'b', 'c'] }, { type: 'string', enum: ['a', 'y', 'b', 'c'] }, 'shared-enum');
    expect(r2.clean).toBe(true);
    expect((valueOf(r2.text) as { enum: string[] }).enum).toEqual(['a', 'x', 'y', 'b', 'c']);
    expect(r2.events.find((e) => e.detail === 'insertions-at-same-position')!.identityPath).toBe('enum');
  });

  it('TC-E18-14 conflicting reorder of servers: MG-006', () => {
    const s = (u: string) => ({ url: `https://${u}.example.com` });
    const b = { ...op, servers: [s('a'), s('b'), s('c')] };
    const r = merge(b, { ...op, servers: [s('b'), s('a'), s('c')] }, { ...op, servers: [s('a'), s('c'), s('b')] }, 'operation');
    expect(rules(r)).toEqual(['MG-006']);
    expect(r.conflicts[0]!.identityPath).toBe('servers');
    // one-sided reorder is taken
    const r2 = merge(b, { ...op, servers: [s('b'), s('a'), s('c')] }, b, 'operation');
    expect(r2.clean).toBe(true);
  });

  it('TC-E18-15 default / example / unknown x-* changed differently: MG-001 on the whole value', () => {
    const b = { type: 'object', default: { a: 1, b: 2 }, 'x-internal': { owner: 'team-a', tags: ['x'] } };
    const c = { type: 'object', default: { a: 1, b: 3 }, 'x-internal': { owner: 'team-b', tags: ['x'] } };
    const i = { type: 'object', default: { a: 5, b: 2 }, 'x-internal': { owner: 'team-a', tags: ['x', 'y'] } };
    const r = merge(b, c, i);
    expect(r.conflicts.map((x) => `${x.rule}@${x.identityPath}`).sort()).toEqual(['MG-001@default', 'MG-001@x-internal']);
    expect(r.conflicts.find((x) => x.identityPath === 'default')!.values).toEqual({ base: b.default, current: c.default, incoming: i.default });
    const pm = { ...op, parameters: [{ ...op.parameters[0]!, example: 10 }] };
    const r2 = merge(pm, { ...pm, parameters: [{ ...pm.parameters[0]!, example: 20 }] }, { ...pm, parameters: [{ ...pm.parameters[0]!, example: 30 }] }, 'operation');
    expect(r2.conflicts.map((x) => `${x.rule}@${x.identityPath}`)).toEqual(['MG-001@parameters[query:limit]/example']);
  });

  it('TC-E18-16 required entries added by both; type array members: set union', () => {
    const b = { type: ['string'], required: ['a'] };
    const r = merge(b, { type: ['string', 'null'], required: ['a', 'b'] }, { type: ['string', 'integer'], required: ['c', 'a'] });
    expect(r.clean).toBe(true);
    expect(valueOf(r.text)).toEqual({ type: ['integer', 'string', 'null'], required: ['a', 'b', 'c'] });
    // removal on one side, unchanged on the other
    const r2 = merge({ required: ['a', 'b'] }, { required: ['a'] }, { required: ['a', 'b', 'c'] });
    expect(valueOf(r2.text)).toEqual({ required: ['a', 'c'] });
  });

  it('TC-E18-17 link header: copy lines added by both merge as a set; own copy-of changed differently is MG-001 on #header/link', () => {
    const v = { type: 'object' };
    const b = S(v, [{ kind: 'copy', target: '../../a/schemas/A.yaml' }]);
    const c = S(v, [{ kind: 'copy', target: '../../a/schemas/A.yaml' }, { kind: 'copy', target: '../../b/schemas/B.yaml' }]);
    const i = S(v, [{ kind: 'copy', target: '../../a/schemas/A.yaml' }, { kind: 'copy', target: '../../c/schemas/C.yaml' }]);
    const r = mergeFile(b, c, i, 'local-schema');
    expect(r.clean).toBe(true);
    expect(r.text).toBe(S(v, [{ kind: 'copy', target: '../../a/schemas/A.yaml' }, { kind: 'copy', target: '../../b/schemas/B.yaml' }, { kind: 'copy', target: '../../c/schemas/C.yaml' }]));
    const b2 = S(v, [{ kind: 'copy-of', target: '../../o/schemas/O.yaml' }]);
    const r2 = mergeFile(b2, S(v, [{ kind: 'copy-of', target: '../../p/schemas/P.yaml' }]), S(v, [{ kind: 'derived-from', target: '../../o/schemas/O.yaml' }]), 'local-schema');
    expect(r2.conflicts.map((x) => `${x.rule}@${x.identityPath}`)).toEqual(['MG-001@#header/link']);
  });

  it('TC-E18-18 parameter renamed on one side, its schema edited on the other: paired, one parameter with both changes', () => {
    const cur = clone(op); cur.parameters[0]!.name = 'pageSize';
    const inc = clone(op); inc.parameters[0]!.schema.maximum = 500;
    const r = merge(op, cur, inc, 'operation');
    expect(r.clean).toBe(true);
    const v = valueOf(r.text) as typeof op;
    expect(v.parameters.filter((p) => p.in === 'query')).toEqual([{ name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 500 } }]);
    const ev = r.events.find((e) => e.kind === 'paired')!;
    expect(ev.rule).toBe('MG-011');
    expect(ev.identityPath).toBe('parameters[query:limit]');
    expect(ev.side).toBe('current');
  });

  it('TC-E18-19 inline oneOf member edited on one side, sibling member edited on the other: paired by position; clean', () => {
    const m1 = { type: 'object', properties: { kind: { const: 'card' }, last4: { type: 'string' }, exp: { type: 'string' } } };
    const m2 = { type: 'object', properties: { kind: { const: 'bank' }, iban: { type: 'string' }, bic: { type: 'string' } } };
    const b = { oneOf: [m1, m2] };
    const c = { oneOf: [{ ...m1, properties: { ...m1.properties, exp: { type: 'string', format: 'date' } } }, m2] };
    const i = { oneOf: [m1, { ...m2, properties: { ...m2.properties, bic: { type: 'string', maxLength: 11 } } }] };
    const r = merge(b, c, i);
    expect(r.clean).toBe(true);
    expect(valueOf(r.text)).toEqual({ oneOf: [c.oneOf[0], i.oneOf[1]] });
    expect(r.events.filter((e) => e.kind === 'paired').map((e) => e.side).sort()).toEqual(['current', 'incoming']);
  });

  it('TC-E18-20 server URL changed on one side, its description on the other: paired', () => {
    const srv = { url: 'https://eu.example.com', description: 'EU', variables: { v: { default: 'v1', enum: ['v1', 'v2'] } } };
    const b = { ...op, servers: [srv] };
    const c = { ...op, servers: [{ ...srv, url: 'https://eu1.example.com' }] };
    const i = { ...op, servers: [{ ...srv, description: 'Europe' }] };
    const r = merge(b, c, i, 'operation');
    expect(r.clean).toBe(true);
    expect((valueOf(r.text) as { servers: unknown[] }).servers).toEqual([{ ...srv, url: 'https://eu1.example.com', description: 'Europe' }]);
    expect(r.events.some((e) => e.kind === 'paired' && e.identityPath === 'servers[url:https:~1~1eu.example.com]')).toBe(true);
  });

  it('TC-E18-21 low-similarity replacement (< 0.6): not paired; remove + add', () => {
    const cur = clone(op); cur.parameters[0] = { name: 'cursor', in: 'query', description: 'Opaque cursor', schema: { type: 'string', format: 'byte' } } as never;
    const inc = clone(op); (inc.responses as Record<string, unknown>)['204'] = { description: 'empty' };
    const r = merge(op, cur, inc, 'operation');
    expect(r.events.filter((e) => e.kind === 'paired')).toEqual([]);
    expect(r.clean).toBe(true);
    const v = valueOf(r.text) as typeof op;
    expect(v.parameters.map((p) => p.name)).toEqual(['cursor', 'X-Tenant-Id']);
    // with a concurrent edit of the replaced parameter, the removal is MG-002 (not a silent duplicate)
    const inc2 = clone(op); inc2.parameters[0]!.schema.maximum = 50;
    expect(rules(merge(op, cur, inc2, 'operation'))).toEqual(['MG-002']);
  });

  it('TC-E18-22 property removed on one side, added to required on the other: MG-013 on the schema', () => {
    const cur = clone(person); delete (cur.properties as Record<string, unknown>).b;
    const inc = clone(person); inc.required = ['a', 'b'];
    const r = merge(person, cur, inc);
    expect(rules(r)).toEqual(['MG-013']);
    expect(r.conflicts[0]!.identityPath).toBe('');
    expect(r.conflicts[0]!.nodes).toEqual(['properties/b', 'required[v:"b"]']);
    expect(r.conflicts[0]!.values).toEqual({ base: person, current: cur, incoming: inc });
  });

  it('TC-E18-23 enum value removed on one side, set as default on the other: MG-013', () => {
    const b = { type: 'string', enum: ['a', 'b', 'c'] };
    const r = merge(b, { type: 'string', enum: ['a', 'b'] }, { type: 'string', enum: ['a', 'b', 'c'], default: 'c' }, 'shared-enum');
    expect(rules(r)).toEqual(['MG-013']);
    expect(r.conflicts[0]!.nodes).toEqual(['default', 'enum']);
    // nested schema: the container is the property schema
    const b2 = { type: 'object', properties: { s: { type: 'string', enum: ['x', 'y'] } } };
    const r2 = merge(b2, { type: 'object', properties: { s: { type: 'string', enum: ['x'] } } }, { type: 'object', properties: { s: { type: 'string', enum: ['x', 'y'], default: 'y' } } });
    expect(r2.conflicts.map((c) => `${c.rule}@${c.identityPath}`)).toEqual(['MG-013@properties/s']);
  });

  it('TC-E18-24 oneOf member removed on one side, mapping to it added on the other: MG-013', () => {
    const b = { oneOf: [{ $ref: './A.yaml' }, { $ref: './B.yaml' }], discriminator: { propertyName: 'kind', mapping: { a: './A.yaml' } } };
    const c = { oneOf: [{ $ref: './A.yaml' }], discriminator: { propertyName: 'kind', mapping: { a: './A.yaml' } } };
    const i = { oneOf: [{ $ref: './A.yaml' }, { $ref: './B.yaml' }], discriminator: { propertyName: 'kind', mapping: { a: './A.yaml', b: './B.yaml' } } };
    const r = merge(b, c, i);
    expect(rules(r)).toEqual(['MG-013']);
    expect(r.conflicts[0]!.nodes).toEqual(['discriminator', 'oneOf']);
  });

  it('TC-E18-25 path parameter renamed on one side, route template changed on the other: MG-013', () => {
    const b = { 'x-apispectree-route': 'GET /orders/{orderId}', parameters: [{ name: 'orderId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }], responses: { '200': { description: 'ok' } } };
    const c = clone(b); c.parameters[0]!.name = 'id';
    const i = { ...clone(b), 'x-apispectree-route': 'GET /orders/{orderId}/items' };
    const r = merge(b, c, i, 'operation');
    expect(rules(r)).toEqual(['MG-013']);
    expect(r.conflicts[0]!.nodes).toEqual(['parameters[path:orderId]', 'x-apispectree-route']);
  });

  it('TC-E18-26 one side not canonically ordered: no spurious changes; result canonical', () => {
    const base = S(person);
    const curText = 'properties:\n  a:\n    maxLength: 5\n    type: string\n  b:\n    type: integer\n  c:\n    type: boolean\nrequired: [a]\ntype: object\n';
    const inc = clone(person); (inc.properties.c as Record<string, unknown>).description = 'C';
    expect(diffValues(orderValue(person, 'Schema'), orderValue(valueOf(curText), 'Schema'), 'Schema')).toEqual([]);
    const r = mergeFile(base, curText, S(inc), 'local-schema');
    expect(r.clean).toBe(true);
    expect(r.events).toEqual([]);
    expect(r.text).toBe(S(inc));
  });

  // ------------------------------------------------------------------------------------------------------------
  // TC-E18-27 property test on corpus bases

  type Edit = { path: (string | number)[]; footprint: string; apply: (root: unknown) => void };
  const files = Object.entries(sampleTreeFiles()).filter(([p]) => p.startsWith('api/') && p.endsWith('.yaml'));
  const bases = files.map(([p, text]) => {
    const kind = classify(p.slice(4), 'templates').kind;
    return { p, text, kind, ctx: rootContextForKind(kind), value: valueOf(text), header: parseYaml(text).header };
  }).filter((b) => b.ctx !== 'Opaque');

  function rng(seed: number) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const at = (root: unknown, path: (string | number)[]) => path.reduce<unknown>((o, k) => (o as Record<string | number, unknown>)[k], root);
  const fp = (path: (string | number)[]) => path.map(String).join('\u0001');

  /** Candidate edits of a base value: text replacement, x-note addition, property add/remove, enum insertion, constraint change, response/parameter addition. None touches a linked pair. */
  function candidates(v: unknown, tag: string): Edit[] {
    const out: Edit[] = [];
    const walk = (node: unknown, path: (string | number)[], parentKey: string | number | undefined) => {
      if (Array.isArray(node)) {
        if (parentKey === 'enum' && node.every((x) => typeof x === 'string')) {
          for (let pos = 0; pos <= node.length; pos++) out.push({ path, footprint: fp(path), apply: (r) => { (at(r, path) as unknown[]).splice(pos, 0, `v_${tag}`); } });
        }
        if (parentKey === 'parameters') out.push({ path, footprint: fp(path), apply: (r) => { (at(r, path) as unknown[]).push({ name: `q_${tag}`, in: 'query', schema: { type: 'string' } }); } });
        node.forEach((x, k) => walk(x, [...path, k], k));
        return;
      }
      if (!isPlainObject(node)) return;
      if (parentKey !== 'properties' && parentKey !== 'mapping' && parentKey !== 'scopes' && parentKey !== 'value' && parentKey !== 'variables' && parentKey !== 'content' && parentKey !== 'responses' && parentKey !== 'links' && parentKey !== 'examples' && parentKey !== 'callbacks' && !(typeof parentKey === 'string' && parentKey.startsWith('{'))) {
        if (typeof node.description === 'string' || typeof node.summary === 'string') {
          const k = typeof node.description === 'string' ? 'description' : 'summary';
          out.push({ path: [...path, k], footprint: fp([...path, k]), apply: (r) => { (at(r, path) as Record<string, unknown>)[k] = `Text ${tag}`; } });
        }
        if (!('$ref' in node) && path.length > 0 && !path.includes('value')) out.push({ path: [...path, 'x-note'], footprint: fp([...path, 'x-note']), apply: (r) => { (at(r, path) as Record<string, unknown>)['x-note'] = tag; } });
        if (typeof node.maxLength === 'number') out.push({ path: [...path, 'maxLength'], footprint: fp([...path, 'maxLength']), apply: (r) => { (at(r, path) as Record<string, unknown>).maxLength = 1000 + tag.length; } });
      }
      if (parentKey === undefined || isPlainObject(node) && node.type === 'object') {
        if (isPlainObject(node.properties)) {
          const pp = [...path, 'properties'];
          const keys = Object.keys(node.properties);
          const req = new Set(Array.isArray(node.required) ? node.required : []);
          for (let pos = 0; pos <= keys.length; pos++) out.push({ path: pp, footprint: fp(pp), apply: (r) => {
            const m = at(r, pp) as Record<string, unknown>;
            const ks = Object.keys(m);
            const o: Record<string, unknown> = {};
            ks.forEach((k, j) => { if (j === pos) o[`p_${tag}`] = { type: 'string' }; o[k] = m[k]; });
            if (pos >= ks.length) o[`p_${tag}`] = { type: 'string' };
            for (const k of ks) delete m[k];
            Object.assign(m, o);
          } });
          for (const k of keys) if (!req.has(k)) out.push({ path: [...pp, k], footprint: fp(pp), apply: (r) => { delete (at(r, pp) as Record<string, unknown>)[k]; } });
        }
      }
      if (isPlainObject(node.responses) && path.length === 0) {
        const rp = ['responses'];
        out.push({ path: rp, footprint: fp(rp), apply: (r) => { (at(r, rp) as Record<string, unknown>)['418'] = { description: `Teapot ${tag}` }; } });
      }
      for (const [k, x] of Object.entries(node)) walk(x, [...path, k], k);
    };
    walk(v, [], undefined);
    return out;
  }
  const related = (a: string, b: string) => a === b || a.startsWith(b + '\u0001') || b.startsWith(a + '\u0001');

  it('TC-E18-27 property test: 5,000 random disjoint, non-linked edit pairs on corpus bases equal sequential application in both orders', () => {
    const times: number[] = [];
    let checked = 0;
    fc.assert(fc.property(fc.nat(bases.length - 1), fc.integer(), fc.integer({ min: 1, max: 3 }), fc.integer({ min: 1, max: 3 }), (fi, seed, nA, nB) => {
      const b = bases[fi]!;
      const r = rng(seed);
      const candA = candidates(b.value, 'cur');
      const candB = candidates(b.value, 'inc');
      if (!candA.length) return true;
      const A: Edit[] = [];
      const B: Edit[] = [];
      for (let k = 0; k < 20 && A.length < nA; k++) { const e = candA[Math.floor(r() * candA.length)]!; if (!A.some((x) => related(x.footprint, e.footprint))) A.push(e); }
      for (let k = 0; k < 20 && B.length < nB; k++) { const e = candB[Math.floor(r() * candB.length)]!; if (!A.some((x) => related(x.footprint, e.footprint)) && !B.some((x) => related(x.footprint, e.footprint))) B.push(e); }
      const apply = (v: unknown, es: Edit[]) => { const x = clone(v); for (const e of es) e.apply(x); return x; };
      const hdr = { links: b.header.links.map((l) => ({ kind: l.kind, target: l.target })) };
      const ser = (v: unknown) => serializeValue(v, b.ctx, hdr);
      const cur = apply(b.value, A);
      const inc = apply(b.value, B);
      const t = performance.now();
      const m = mergeFile(b.text, ser(cur), ser(inc), b.kind, { file: b.p });
      times.push(performance.now() - t);
      const ab = ser(apply(apply(b.value, A), B));
      const ba = ser(apply(apply(b.value, B), A));
      expect(m.clean).toBe(true);
      expect(m.text).toBe(ab);
      expect(m.text).toBe(ba);
      checked++;
      return true;
    }), { numRuns: 5000, seed: 20260928 });
    times.sort((x, y) => x - y);
    measure('E-18', 'property.cases', checked);
    measure('E-18', 'merge.ms.p50', Number(times[Math.floor(times.length * 0.5)]!.toFixed(3)));
    measure('E-18', 'merge.ms.p95', Number(times[Math.floor(times.length * 0.95)]!.toFixed(3)));
    expect(checked).toBeGreaterThan(4500);
  });
});

afterAll(() => {
  note('E-18', 'Engine is policy-parametric: the renderer, the inner driver and merge resolve all re-run the same deterministic merge with a different decision for conflicts (current/base/incoming/inner or an explicit resolution); this keeps variants, resolutions and --prepare-ide stages consistent by construction.');
  note('E-18', 'Linked pairs (MG-013) are detected before merging from the two per-side diffs and turned into forced nodes; the rule required<->properties fires on property add/remove only (a documentation edit of a property next to a required change is not linked). Changes identical on both sides are excluded.');
  note('E-18', 'Edit pairing gap rule for protected sequences: candidates must lie between the same matched neighbours in base and side (DD "same position after removing unmatched elements"); sim is the Jaccard index of (leaf JSON path, canonical value) pairs.');
  note('E-18', 'Limitation: JS objects enumerate integer-like keys first, so an ordered `properties` map whose keys look like array indexes ("1", "2") loses authored order relative to other keys; needs a Map-based value model if such names occur in the corpus.');
  note('E-18', 'Limitation: comments owned by an element whose identity changed by pairing stay keyed by the side identity; they survive only through the side that kept the old identity.');
});
