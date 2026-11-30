import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { apiCompare } from 'api-smart-diff';
import { buildModel } from '../../src/compare/model.ts';
import { CLASSIFICATION_TABLE, classifyChanges, classifyStats, diffModels, resetClassifyMemo, worstClass } from '../../src/compare/classify.ts';
import type { Change, ChangeClass } from '../../src/compare/types.ts';
import { measure, note, POC_ROOT, time } from '../lib.ts';
import { PAIRS, pairDocs, type Expected, type Pair } from './pairs.ts';
import { recursiveDoc } from '../E-10/fixtures.ts';

type Doc = Record<string, unknown>;
const info = { title: 't', version: '1' };

function classify(b: Doc, a: Doc): Change[] {
  return classifyChanges(buildModel(b), buildModel(a));
}
function overall(cs: Change[]): Expected {
  return worstClass(cs.map((c) => c.class)) ?? 'none';
}
function ours(p: Pair): Expected {
  const [b, a] = pairDocs(p);
  return overall(classify(b, a));
}
/** One schema used in a request body and in a response body. */
function bothDirs(before: unknown, after: unknown): { request: Change[]; response: Change[] } {
  const mk = (schema: unknown, where: 'request' | 'response'): Doc => ({
    openapi: '3.1.0', info,
    paths: { '/x': { post: where === 'request' ? { requestBody: { content: { 'application/json': { schema } } }, responses: { '204': { description: 'ok' } } } : { responses: { '200': { description: 'ok', content: { 'application/json': { schema } } } } } } },
  });
  return { request: classify(mk(before, 'request'), mk(after, 'request')), response: classify(mk(before, 'response'), mk(after, 'response')) };
}
const classes = (cs: Change[]) => cs.map((c) => c.class);

/** Explained differences between api-smart-diff 2.0.2 and the port (TC-E11-11). 1.0.6 differed on 15 pairs; 2.0.2 agrees on 10 of them. */
const EXPLAINED: Record<string, string> = {
  'op-operationId-changed': 'asd treats operationId as an annotation; HLD §5.1 reports an operation rename as breaking for generated clients.',
  'property-reordered': 'asd ignores property order; the port keeps properties as a protected order (needed by the equality gate) and reports a reorder as an annotation.',
  'property-removed-required': 'api-smart-diff 2.x classifies removing a request property as risky (the server stops reading a value clients still send) and counts here as breaking; the port classifies by validation: without additionalProperties: false the request value set widens, so non-breaking. The port has no risky class.',
  'default-added': 'api-smart-diff 2.x treats `default` as an annotation in every direction; the port keeps the 1.0.6 rule [S,I,I] inverted for responses: a client that reads a missing response field as "no value" must now apply the default, so adding one is breaking in responses.',
  'op-response-removed': 'api-smart-diff 2.x classifies removing a documented response as non-breaking (clients only stop receiving it); the port classifies it as breaking because generated clients lose the typed response (the ApiError union of the TS package changes).',
  'op-response-header-removed': 'api-smart-diff 2.x classifies removing a response header as non-breaking; the port classifies it as breaking, because a client that reads the header gets nothing.',
  'op-link-changed': 'api-smart-diff 2.x classifies a changed link target (`operationId`) as breaking; the port has no rules for Link Objects yet and reports the change as unclassified (port gap; links are not used by the generators).',
};

describe('E-11 change classifier port', () => {
  it('TC-E11-01 100 synthetic change pairs agree with the expected classes', () => {
    expect(PAIRS).toHaveLength(100);
    expect(new Set(PAIRS.map((p) => p.id)).size).toBe(100);
    const t0 = performance.now();
    const wrong = PAIRS.map((p) => ({ id: p.id, expected: p.expected, got: ours(p) })).filter((r) => r.got !== r.expected);
    measure('E-11', 'pairs ms (100 pairs, models included)', Math.round(performance.now() - t0));
    expect(wrong).toEqual([]);
    measure('E-11', 'agreement', '100/100');
  });

  it('TC-E11-02 enum value added: request non-breaking, response breaking', () => {
    const r = bothDirs({ type: 'string', enum: ['a'] }, { type: 'string', enum: ['a', 'b'] });
    expect(classes(r.request)).toEqual(['non-breaking']);
    expect(classes(r.response)).toEqual(['breaking']);
    expect(r.request[0]!.identityPath).toBe('POST /x/requestBody/content/application~1json/schema/enum[v:"b"]');
    expect(r.response[0]!.direction).toBe('response');
  });

  it('TC-E11-03 property made required: request breaking, response non-breaking', () => {
    const b = { type: 'object', properties: { a: { type: 'string' } } };
    const r = bothDirs(b, { ...b, required: ['a'] });
    expect(classes(r.request)).toEqual(['breaking']);
    expect(classes(r.response)).toEqual(['non-breaking']);
  });

  it('TC-E11-04 "null" added to type: per final table (request non-breaking, response breaking)', () => {
    const r = bothDirs({ type: ['string'] }, { type: ['string', 'null'] });
    expect(classes(r.request)).toEqual(['non-breaking']);
    expect(classes(r.response)).toEqual(['breaking']);
    const s = bothDirs({ type: 'string' }, { type: ['string', 'null'] });
    expect(classes(s.request)).toEqual(['non-breaking']);
    expect(classes(s.response)).toEqual(['breaking']);
    // reconciled with the 3.0 nullable rule
    const n = bothDirs({ type: 'string' }, { type: 'string', nullable: true });
    expect(classes(n.request)).toEqual(['non-breaking']);
    expect(classes(n.response)).toEqual(['breaking']);
    note('E-11', 'TC-04 final: adding a type member (including "null") is non-breaking in requests and breaking in responses; removing is the reverse. 3.0 nullable: true is reconciled to the same rule (api-smart-diff 1.0.6 classifies nullable added as breaking in requests, which contradicts the widening semantics).');
  });

  it('TC-E11-05 const added / changed per table', () => {
    const add = bothDirs({ type: 'string' }, { type: 'string', const: 'x' });
    expect([classes(add.request), classes(add.response)]).toEqual([['breaking'], ['non-breaking']]);
    const chg = bothDirs({ type: 'string', const: 'x' }, { type: 'string', const: 'y' });
    expect([classes(chg.request), classes(chg.response)]).toEqual([['breaking'], ['breaking']]);
  });

  it('TC-E11-06 prefixItems: appended item follows items rules; item at a position follows schema rules', () => {
    const app = bothDirs({ type: 'array', prefixItems: [{ type: 'string' }] }, { type: 'array', prefixItems: [{ type: 'string' }, { type: 'integer' }] });
    expect([classes(app.request), classes(app.response)]).toEqual([['breaking'], ['non-breaking']]);
    expect(app.request[0]!.identityPath).toMatch(/prefixItems\[i:1\]$/);
    const pos = bothDirs({ type: 'array', prefixItems: [{ type: 'string', maxLength: 5 }] }, { type: 'array', prefixItems: [{ type: 'string', maxLength: 3 }] });
    expect([classes(pos.request), classes(pos.response)]).toEqual([['breaking'], ['non-breaking']]);
    expect(pos.request[0]!.identityPath).toMatch(/prefixItems\[i:0\]\/maxLength$/);
  });

  it('TC-E11-07 dependentRequired added in request is breaking', () => {
    const b = { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } } };
    const r = bothDirs(b, { ...b, dependentRequired: { a: ['b'] } });
    expect(classes(r.request)).toEqual(['breaking']);
    expect(classes(r.response)).toEqual(['non-breaking']);
    const s = bothDirs({ ...b, dependentSchemas: {} }, { ...b, dependentSchemas: { a: { required: ['b'] } } });
    expect(classes(s.request)).toEqual(['breaking']);
  });

  it('TC-E11-08 exclusive bounds tightened in request and loosened in response are both breaking', () => {
    const t = bothDirs({ type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 10 }, { type: 'number', exclusiveMinimum: 1, exclusiveMaximum: 10 });
    expect(classes(t.request)).toEqual(['breaking']);
    const l = bothDirs({ type: 'number', exclusiveMaximum: 10 }, { type: 'number', exclusiveMaximum: 20 });
    expect(classes(l.response)).toEqual(['breaking']);
  });

  it('TC-E11-09 description, examples and $comment changes are annotations', () => {
    const r = bothDirs({ type: 'string', description: 'a', examples: ['x'], $comment: 'c' }, { type: 'string', description: 'b', examples: ['y'], $comment: 'd' });
    expect(classes(r.request)).toEqual(['annotation', 'annotation', 'annotation']);
    expect(classes(r.response)).toEqual(['annotation', 'annotation', 'annotation']);
  });

  it('TC-E11-10 an uncovered keyword change is unclassified', () => {
    const r = bothDirs({ type: 'object' }, { type: 'object', propertyNames: { pattern: '^[a-z]+$' } });
    expect(r.request).toMatchObject([{ class: 'unclassified', action: 'add', identityPath: 'POST /x/requestBody/content/application~1json/schema/propertyNames' }]);
    const x = bothDirs({ type: 'string', 'x-internal': 1 }, { type: 'string', 'x-internal': 2 });
    expect(classes(x.request)).toEqual(['unclassified']);
  });

  it('TC-E11-11 3.0-equivalent pairs compared with api-smart-diff: differences listed and explained', () => {
    // api-smart-diff 2.x adds `risky` (may break some clients) and `deprecated`; the port has no risky class, so risky counts as breaking
    const asdClass = (t: string): ChangeClass => (t === 'deprecated' ? 'annotation' : t === 'risky' ? 'breaking' : (t as ChangeClass));
    const rows: { id: string; asd: Expected; port: Expected; explanation?: string }[] = [];
    let compared = 0;
    for (const p of PAIRS) {
      if (p.v31) continue;
      compared++;
      const [b, a] = pairDocs(p, '3.0.3');
      // deep copies: api-smart-diff 1.0.6 mutated its inputs; 2.x does not, but the copies keep the comparison independent
      const { diffs } = apiCompare(structuredClone(b), structuredClone(a));
      const asd = worstClass(diffs.map((d) => asdClass(d.type))) ?? 'none';
      const port = overall(classifyChanges(buildModel(b), buildModel(a)));
      if (asd !== port) {
        const key = p.id.replace(/^(req|res)-/, '');
        rows.push({ id: p.id, asd, port, ...(EXPLAINED[key] ? { explanation: EXPLAINED[key] } : {}) });
      }
    }
    measure('E-11', 'asd comparison: pairs compared', compared);
    measure('E-11', 'asd comparison: differing pairs', rows.length);
    for (const r of rows) note('E-11', `TC-11 ${r.id}: api-smart-diff ${r.asd}, port ${r.port}. ${r.explanation ?? 'UNEXPLAINED'}`);
    expect(rows.filter((r) => !r.explanation)).toEqual([]);
  });

  it('TC-E11-12 change inside a shared subtree used by 50 operations: reported once per use context, no re-expansion', () => {
    const mk = (maxLength: number): Doc => {
      const paths: Record<string, unknown> = {};
      for (let i = 0; i < 50; i++) paths[`/r${i}`] = { get: { operationId: `get${i}`, responses: { '200': { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Wrapper' } } } } } } };
      return {
        openapi: '3.1.0', info, paths,
        components: { schemas: { Wrapper: { type: 'object', properties: { item: { $ref: '#/components/schemas/Shared' }, other: { $ref: '#/components/schemas/Shared' } } }, Shared: { type: 'object', properties: { name: { type: 'string', maxLength } } } } },
      };
    };
    const b = buildModel(mk(10));
    const a = buildModel(mk(5));
    resetClassifyMemo();
    const { value: cs, ms } = time(() => classifyChanges(b, a));
    // one change per operation use of each position; both positions share the same compared pair
    expect(cs).toHaveLength(100);
    expect(new Set(cs.map((c) => c.operation)).size).toBe(50);
    expect(cs.every((c) => c.class === 'non-breaking' && c.direction === 'response' && c.rule === 'max-bound')).toBe(true);
    // the subtree pair (Wrapper, Shared, name) is compared once; everything else is a memo hit
    expect(classifyStats.schemaPairs).toBe(3);
    expect(classifyStats.memoHits).toBe(50);
    measure('E-11', 'shared-subtree classify ms (50 ops)', Math.round(ms * 100) / 100);
    measure('E-11', 'shared-subtree schema pairs compared / memo hits', `${classifyStats.schemaPairs} / ${classifyStats.memoHits}`);
  });

  it('TC-E11-13 diffModels gives unclassified identity-path edits (sync gate primitive)', () => {
    const b: Doc = { openapi: '3.1.0', info, paths: { '/x/{id}': { get: { parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'object', required: ['a'], properties: { a: { type: 'string' } } } } } } } } } } };
    const a = structuredClone(b) as any;
    a.paths['/x/{id}'].get.responses['200'].content['application/json'].schema.required = ['a', 'b'];
    a.paths['/x/{id}'].get.responses['200'].content['application/json'].schema.properties.b = { type: 'integer' };
    const edits = diffModels(buildModel(b), buildModel(a));
    expect(edits).toEqual([
      { identityPath: 'GET /x/{}/responses/200/content/application~1json/schema/properties/b', action: 'add', after: { type: 'integer' } },
      { identityPath: 'GET /x/{}/responses/200/content/application~1json/schema/required[v:"b"]', action: 'add', after: 'b' },
    ]);
  });

  it('TC-E11-15 change inside a reference cycle is classified through the SCC table, not as a renumbering', () => {
    const b = recursiveDoc({ node: 'Node', a: 'A', b: 'B' }) as any;
    const a = structuredClone(b);
    a.components.schemas.B.properties.count.maximum = 10;
    const cs = classifyChanges(buildModel(b), buildModel(a));
    expect(cs.map((c) => [c.class, c.rule])).toEqual([['non-breaking', 'max-bound']]);
    expect(cs[0]!.identityPath).toMatch(/\$cycle\[i:\d\]\/properties\/count\/maximum$/);
    // a renamed copy of the recursive schemas has no changes at all
    expect(classifyChanges(buildModel(b), buildModel(recursiveDoc({ node: 'N2', a: 'A2', b: 'B2' })))).toEqual([]);
  });

  it('TC-E11-14 final 3.1 classification table is recorded', () => {
    const md = [
      '# E-11 final classification table (OpenAPI 3.1, api-smart-diff 1.0.6 port)',
      '',
      'Generated by `poc/E-11/E-11.test.ts` from `CLASSIFICATION_TABLE` in `src/compare/classify.ts`. Classes are for the request direction (request bodies, parameters); "response" gives the response-direction class (response bodies, response headers, callback requests). B = breaking, N = non-breaking, A = annotation, U = unclassified. Proposed for HLD §5.5 / DD §6.8.4.',
      '',
      '| Area | Add | Remove | Replace | Response | Source |',
      '| --- | --- | --- | --- | --- | --- |',
      ...CLASSIFICATION_TABLE.map((r) => `| ${r.area} | ${r.add} | ${r.remove} | ${r.replace} | ${r.response} | ${r.source} |`),
      '',
      'Port effort per rule (POC): schema keyword rules about 0.1 d each (26 rules), OpenAPI structure rules (parameters, request bodies, content, responses, headers, callbacks) about 1 d together, security about 0.3 d, the hash-pair memo and identity paths about 0.5 d. The api-smart-diff source is shipped minified only (the source map has no sources), so the rule tables were read from the formatted bundle.',
      '',
    ].join('\n');
    writeFileSync(join(POC_ROOT, 'E-11', 'classification-3.1.md'), md);
    for (const r of CLASSIFICATION_TABLE) note('E-11', `table: ${r.area} — add ${r.add}; remove ${r.remove}; replace ${r.replace}; response ${r.response} (${r.source})`);
    expect(CLASSIFICATION_TABLE.length).toBeGreaterThan(30);
  });
});
