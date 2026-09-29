import { describe, it, expect } from 'vitest';
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree, type Tree } from '../../src/layout/tree.ts';
import { buildLinkGraph } from '../../src/layout/linkGraph.ts';
import { runCheck } from '../../src/lint/check.ts';
import { planFixes } from '../../src/lint/fix.ts';
import { createFingerprinter } from '../../src/lint/fingerprint.ts';
import { materialize } from '../../src/txn/plan.ts';
import { applyPatchToText } from '../../src/txn/astPatch.ts';
import type { CheckOptions } from '../../src/lint/types.ts';
import { measure, note } from '../lib.ts';
import { A, files, schema } from '../E-13/helpers.ts';

const NONE: CheckOptions = { engine: 'none' };
const CUST = {
  create: A('operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml'),
  get: A('operations/v1GetOrder/schemas/V1GetOrderCustomer.yaml'),
  list: A('operations/v1ListOrders/schemas/V1ListOrdersCustomer.yaml'),
};
const drifted = (text: string) => { const out = text.replace('description: Full name\n    type: string\n', 'description: Full name\n    type: string\n    maxLength: 80\n'); if (out === text) throw new Error('drift anchor not found'); return out; };
const tree = (f: Record<string, string>) => loadTree(new MemoryStore(f));
async function check(f: Record<string, string>, o: CheckOptions = {}) { return runCheck(await tree(f), { ...NONE, ...o }); }
async function applyPlans(t: Tree, f: Record<string, string>, only: string[]): Promise<Record<string, string>> {
  const p = await planFixes(t, { only }, NONE);
  const w = await materialize(t, t.store, p.plans.flatMap((x) => x.edits));
  const out = { ...f };
  for (const [k, v] of w) { if (v === null) delete out[k]; else out[k] = v; }
  return out;
}

describe('E-14 custom evaluators and fingerprints', () => {
  it('TC-E14-01 reference into another operation folder gives IS-001 with a conditional fix plan', async () => {
    const f = files();
    const item = A('operations/v1ListOrders/schemas/V1ListOrdersResponseItem.yaml');
    f[item] = f[item]!.replace('  customer:\n', '  payment:\n    $ref: ../../v1CreateOrder/schemas/V1CreateOrderPayment.yaml\n  customer:\n');
    const t = await tree(f);
    const r = await runCheck(t, NONE);
    const is1 = r.findings.find((x) => x.rule === 'IS-001')!;
    expect(is1.location.file).toBe(item);
    expect(is1.remediation.fixability).toBe('conditional');
    expect(is1.remediation.command).toBe('apicli fix --write --only IS-001');
    expect(is1.related?.[0]?.file).toBe(A('operations/v1CreateOrder/schemas/V1CreateOrderPayment.yaml'));
    // opt-in: not planned without --only
    expect((await planFixes(t, {}, NONE)).plans.some((p) => p.resolves.includes(is1.id))).toBe(false);
    const plan = (await planFixes(t, { only: ['IS-001'] }, NONE)).plans[0]!;
    expect(plan.newNames?.sort()).toEqual(['V1ListOrdersPayment', 'V1ListOrdersPaymentBank', 'V1ListOrdersPaymentCard']);
    expect(plan.planned.every((p) => p.type === 'copy')).toBe(true);
    const out = await applyPlans(t, f, ['IS-001']);
    const copy = out[A('operations/v1ListOrders/schemas/V1ListOrdersPayment.yaml')]!;
    expect(copy).toMatch(/^# apispectree:copy-of \.\.\/\.\.\/v1CreateOrder\/schemas\/V1CreateOrderPayment\.yaml\n/);
    expect(copy).toContain('$ref: ./V1ListOrdersPaymentCard.yaml');
    expect(out[A('operations/v1CreateOrder/schemas/V1CreateOrderPayment.yaml')]).toContain('# apispectree:copy ../../v1ListOrders/schemas/V1ListOrdersPayment.yaml');
    const after = await check(out);
    expect(after.findings.filter((x) => x.rule === 'IS-001' || x.rule === 'IS-013' || x.rule === 'RF-002')).toEqual([]);
  });

  it('TC-E14-02 enum file with properties gives IS-003', async () => {
    const r = await check(files({ [A('shared/enums/OrderStatus.yaml')]: schema({ type: 'string', enum: ['a'], properties: { x: { type: 'string' } } }) }));
    const f = r.findings.filter((x) => x.rule === 'IS-003');
    expect(f.map((x) => x.location.pointer)).toEqual(['/properties']);
    expect(f[0]!.actual).toBe('properties');
  });

  it('TC-E14-03 shared error model in a request body, and via a local schema also used in a 200: IS-009 both', async () => {
    const f = files();
    const create = A('operations/v1CreateOrder/operation.yaml');
    f[create] = f[create]!.replace('$ref: ./schemas/V1CreateOrderRequest.yaml', '$ref: ../../shared/errors/Error.yaml');
    const get = A('operations/v1GetOrder/operation.yaml');
    f[A('operations/v1GetOrder/schemas/V1GetOrderProblem.yaml')] = schema({ type: 'object', properties: { error: { $ref: '../../../shared/errors/Error.yaml' } } });
    f[get] = f[get]!.replace('$ref: ./schemas/V1GetOrderResponse.yaml', '$ref: ./schemas/V1GetOrderProblem.yaml').replace('$ref: ../../shared/errors/Error.yaml', '$ref: ./schemas/V1GetOrderProblem.yaml');
    const r = await check(f);
    const is9 = r.findings.filter((x) => x.rule === 'IS-009');
    expect(is9.map((x) => [x.location.file, x.context?.operationId, x.context?.direction]).sort()).toEqual([
      [create, 'v1CreateOrder', 'request'],
      [A('operations/v1GetOrder/schemas/V1GetOrderProblem.yaml'), 'v1GetOrder', 'response'],
    ].sort());
  });

  it('TC-E14-04 simple type with enum gives IS-010 with a conditional move-to-enums plan', async () => {
    const f = files({ [A('shared/types/Currency.yaml')]: schema({ type: 'string', enum: ['EUR', 'USD'] }) });
    const req = A('operations/v1CreateOrder/schemas/V1CreateOrderRequest.yaml');
    f[req] = f[req]!.replace('  note:\n', '  currency:\n    $ref: ../../../shared/types/Currency.yaml\n  note:\n');
    const t = await tree(f);
    const r = await runCheck(t, NONE);
    const is10 = r.findings.find((x) => x.rule === 'IS-010')!;
    expect(is10.location.pointer).toBe('/enum');
    expect(is10.remediation.fixability).toBe('conditional');
    const p = await planFixes(t, {}, NONE);
    const plan = p.plans.find((x) => x.resolves.includes(is10.id))!;
    expect(plan.planned).toEqual([{ type: 'relocation', from: { file: A('shared/types/Currency.yaml'), pointer: '' }, to: { file: A('shared/enums/Currency.yaml'), pointer: '' } }]);
    const out = await applyPlans(t, f, ['IS-010']);
    expect(out[A('shared/enums/Currency.yaml')]).toBeDefined();
    expect(out[A('shared/types/Currency.yaml')]).toBeUndefined();
    expect(out[req]).toContain('$ref: ../../../shared/enums/Currency.yaml');
    const after = await check(out);
    expect(after.findings.filter((x) => ['IS-010', 'IS-003', 'RF-002'].includes(x.rule))).toEqual([]);
  });

  it('TC-E14-05 copy group with one drifted member, no base: the majority version is the reference member', async () => {
    const f = files();
    f[CUST.create] = drifted(f[CUST.create]!); // the origin drifts; the two copies agree
    const r = await check(f);
    const is12 = r.findings.filter((x) => x.rule === 'IS-012');
    expect(is12.map((x) => x.location.file)).toEqual([CUST.create]);
    expect(is12[0]!.related).toEqual([{ file: CUST.get, role: 'reference-member' }, { file: CUST.create, role: 'origin' }]);
    expect(is12[0]!.actual).toEqual(['/properties/name/maxLength']);
  });

  it('TC-E14-06 two members, tie, no base: the origin is the reference member', async () => {
    const f = files();
    f[CUST.create] = f[CUST.create]!.replace('\n# apispectree:copy ../../v1ListOrders/schemas/V1ListOrdersCustomer.yaml', '');
    f[CUST.list] = f[CUST.list]!.replace('# apispectree:copy-of ../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml\n', '');
    f[CUST.get] = drifted(f[CUST.get]!);
    const r = await check(f);
    const is12 = r.findings.filter((x) => x.rule === 'IS-012');
    expect(is12.map((x) => x.location.file)).toEqual([CUST.get]);
    expect(is12[0]!.related?.[0]).toEqual({ file: CUST.create, role: 'reference-member' });
  });

  it('TC-E14-07 with a base revision, the member changed most recently is the reference', async () => {
    const f = files();
    f[CUST.list] = drifted(f[CUST.list]!);
    const r = await check(f, { changedSince: { [CUST.list]: 2000, [CUST.get]: 1000 } });
    const is12 = r.findings.filter((x) => x.rule === 'IS-012');
    expect(is12.map((x) => x.location.file).sort()).toEqual([CUST.create, CUST.get].sort());
    for (const x of is12) expect(x.related?.[0]).toEqual({ file: CUST.list, role: 'reference-member' });
  });

  it('TC-E14-08 documentation drift only gives IS-014, not IS-012', async () => {
    const f = files();
    f[CUST.list] = f[CUST.list]!.replace('description: Full name', 'description: Full legal name');
    const r = await check(f);
    expect(r.findings.filter((x) => x.rule === 'IS-012')).toEqual([]);
    const is14 = r.findings.filter((x) => x.rule === 'IS-014');
    expect(is14.map((x) => x.location.file)).toEqual([CUST.list]);
    expect(is14[0]!.level).toBe('I');
  });

  it('TC-E14-09 origin deleted: IS-013 conditional fix promotes the first remaining copy and rewrites links', async () => {
    const f = files({ [CUST.create]: null });
    const t = await tree(f);
    const r = await runCheck(t, NONE);
    const is13 = r.findings.filter((x) => x.rule === 'IS-013');
    expect(is13.map((x) => [x.location.file, x.message.template, x.remediation.fixability])).toEqual([
      [CUST.get, 'dangling-origin', 'conditional'], [CUST.list, 'dangling-origin', 'conditional'],
    ]);
    const out = await applyPlans(t, f, ['IS-013']);
    expect(out[CUST.get]!.startsWith('# apispectree:copy ../../v1ListOrders/schemas/V1ListOrdersCustomer.yaml\n')).toBe(true);
    expect(out[CUST.list]!.startsWith('# apispectree:copy-of ../../v1GetOrder/schemas/V1GetOrderCustomer.yaml\n')).toBe(true);
    const lg = buildLinkGraph(await tree(out));
    expect(lg.problems).toEqual([]);
    expect(lg.groups.get(CUST.get)?.members).toEqual([CUST.list]);
  });

  it('TC-E14-10 nested copy group: a change inside the nested copy changes only that group’s copy fingerprint', async () => {
    const f = files();
    const cr = A('operations/v1CreateOrder/schemas/V1CreateOrderResponse.yaml');
    const gr = A('operations/v1GetOrder/schemas/V1GetOrderResponse.yaml');
    f[cr] = schema(JSON.parse(JSON.stringify((await tree(f)).file(cr)!.value)), [{ kind: 'copy', target: '../../v1GetOrder/schemas/V1GetOrderResponse.yaml' }]);
    f[gr] = schema(JSON.parse(JSON.stringify((await tree(f)).file(gr)!.value)), [{ kind: 'copy-of', target: '../../v1CreateOrder/schemas/V1CreateOrderResponse.yaml' }]);
    const fps = async (fl: Record<string, string>) => {
      const t = await tree(fl);
      const fp = createFingerprinter(t, buildLinkGraph(t));
      return { cr: fp.fingerprint(cr, 'copy'), gr: fp.fingerprint(gr, 'copy'), grS: fp.fingerprint(gr, 'structural'), cust: fp.fingerprint(CUST.get, 'copy') };
    };
    const before = await fps(f);
    expect(before.cr).toBe(before.gr);
    const g = { ...f, [CUST.get]: drifted(f[CUST.get]!) };
    const after = await fps(g);
    expect(after.cust).not.toBe(before.cust); // nested group changed
    expect(after.gr).toBe(before.gr); // enclosing group's copy fingerprint did not
    expect(after.grS).not.toBe(before.grS); // (the structural form does follow the nested change)
    const r = await check(g);
    expect(r.findings.filter((x) => x.rule === 'IS-012').map((x) => x.location.file)).toEqual([CUST.get]);
  });

  it('TC-E14-11 unlinked equal-structure schemas equal to a group: IS-006 lists the group and the patch command, links nothing', async () => {
    const shape = { type: 'object', required: ['name'], properties: { name: { type: 'string', description: 'Name' }, email: { $ref: '../../../shared/types/Email.yaml' } } };
    const a = A('operations/onOrderCreated/schemas/OnOrderCreatedBuyer.yaml');
    const b = A('operations/v1ListOrders/schemas/V1ListOrdersBuyer.yaml');
    const f = files({ [a]: schema(shape), [b]: schema(shape) });
    const t = await tree(f);
    const r = await runCheck(t, NONE);
    const is6 = r.findings.filter((x) => x.rule === 'IS-006' && (x.location.file === a || x.location.file === b));
    expect(is6.length).toBe(2);
    for (const x of is6) {
      expect(x.message.template).toBe('duplicate-of-group');
      expect(x.related?.[0]).toEqual({ file: CUST.create, role: 'group-origin' });
      expect(x.remediation.fixability).toBe('manual');
      expect(x.remediation.choices?.[0]?.command).toBe(`apicli patch ${x.location.file} --from-report <report.json> --finding ${x.id} --choice 0 --write`);
      expect(x.remediation.choices?.[0]?.patch?.[0]).toEqual({ op: 'add', path: '/@links/-', value: { kind: 'copy-of', target: '../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml' } });
    }
    // nothing linked automatically: no fix plan touches them
    expect((await planFixes(t, {}, NONE)).plans.flatMap((p) => p.edits).filter((e) => e.file === a || e.file === b)).toEqual([]);
    // the choice patch, applied, links the file
    const linked = applyPatchToText(f[a]!, 'Schema', is6.find((x) => x.location.file === a)!.remediation.choices![0]!.patch!);
    expect(linked.startsWith('# apispectree:copy-of ../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml\n')).toBe(true);
  });

  it('TC-E14-12 hand-chosen names that differ, same structure: fingerprints equal', async () => {
    const f = files({ [A('operations/onOrderCreated/schemas/Purchaser.yaml')]: schema({ type: 'object', required: ['name'], properties: { name: { type: 'string', description: 'x' }, email: { $ref: '../../../shared/types/Email.yaml' } } }) });
    const t = await tree(f);
    const fp = createFingerprinter(t, buildLinkGraph(t));
    const s = fp.fingerprint(A('operations/onOrderCreated/schemas/Purchaser.yaml'), 'structural');
    expect(fp.fingerprint(CUST.create, 'structural')).toBe(s);
    expect(fp.fingerprint(CUST.get, 'structural')).toBe(s);
    expect(fp.fingerprint(CUST.list, 'copy')).toBe(fp.fingerprint(CUST.create, 'copy'));
  });

  it('TC-E14-13 discriminator without full mapping: SC-011 safe fix adds the implicit values', async () => {
    const pay = A('operations/v1CreateOrder/schemas/V1CreateOrderPayment.yaml');
    const f = files();
    f[pay] = f[pay]!.replace('    card: ./V1CreateOrderPaymentCard.yaml\n', '');
    const t = await tree(f);
    const r = await runCheck(t, NONE);
    const sc = r.findings.find((x) => x.rule === 'SC-011')!;
    expect(sc.level).toBe('N');
    expect(sc.remediation.fixability).toBe('safe');
    expect(sc.remediation.patch).toEqual([{ op: 'add', path: '/discriminator/mapping/V1CreateOrderPaymentCard', value: './V1CreateOrderPaymentCard.yaml' }]);
    const out = await applyPlans(t, f, ['SC-011']);
    expect(out[pay]).toContain('V1CreateOrderPaymentCard: ./V1CreateOrderPaymentCard.yaml');
    expect((await check(out)).findings.filter((x) => x.rule === 'SC-011')).toEqual([]);
  });

  it('TC-E14-14 maxLength and default siblings next to a shared $ref give SC-012', async () => {
    const req = A('operations/v1CreateOrder/schemas/V1CreateOrderRequest.yaml');
    const f = files();
    f[req] = f[req]!.replace('  note:\n', '  contact:\n    $ref: ../../../shared/types/Email.yaml\n    description: Contact address\n    maxLength: 100\n    default: a@b.test\n  note:\n');
    const r = await check(f);
    const sc = r.findings.filter((x) => x.rule === 'SC-012');
    expect(sc.map((x) => x.location.pointer).sort()).toEqual(['/properties/contact/default', '/properties/contact/maxLength']);
  });

  it('TC-E14-15 default outside enum; default failing a catastrophic pattern within the time limit; unsupported pattern', async () => {
    const f = files({
      [A('operations/v1ListOrders/schemas/V1ListOrdersFilter.yaml')]: schema({
        type: 'object',
        properties: {
          mode: { type: 'string', enum: ['a', 'b'], default: 'c' },
          code: { type: 'string', pattern: '^(a+)+$', default: 'a'.repeat(40) + '!' },
          twice: { type: 'string', pattern: '^(a)\\1$', default: 'aa' },
          fine: { type: 'string', pattern: '^[a-z]{2}$', default: 'ok' },
        },
      }),
    });
    const t0 = performance.now();
    const r = await check(f);
    const ms = performance.now() - t0;
    const sc = r.findings.filter((x) => x.rule === 'SC-013');
    expect(sc.map((x) => [x.location.pointer, (x.expected as { keywords: string[] }).keywords])).toEqual([
      ['/properties/code/default', ['pattern']],
      ['/properties/mode/default', ['enum']],
    ]);
    const cov = r.coverage.find((c) => c.rule === 'SC-013')!;
    expect(cov.state).toBe('unsupported');
    expect(cov.reason).toMatch(/V1ListOrdersFilter.yaml: a default could not be checked \(pattern evaluation not supported\)/);
    measure('E-14', 'catastrophicPatternCheckMs', Math.round(ms));
    expect(ms).toBeLessThan(5000);
    note('E-14', 'P-14 confirmed without a new dependency: a Pike-VM (Thompson NFA) engine evaluates ECMA patterns in O(pattern x input); ^(a+)+$ against 40 a\'s + "!" completes in milliseconds. Backreferences, lookaround and \\p{} are refused and reported as coverage unsupported.');
  });

  it('TC-E14-16 fingerprints unchanged when unrelated lines are inserted above', async () => {
    const f = files();
    f[CUST.list] = drifted(f[CUST.list]!);
    const bank = A('operations/v1CreateOrder/schemas/V1CreateOrderPaymentBank.yaml');
    f[bank] = f[bank]!.replace('  iban:\n    type: string\n', '  iban:\n    type: string\n    enum: [x]\n    default: y\n');
    const r1 = await check(f);
    const g = { ...f };
    for (const p of [CUST.list, bank, CUST.create]) g[p] = g[p]!.replace(/^((?:# apispectree:.*\n)*)/, '$1# note one\n# note two\n# note three\n');
    g[bank] = g[bank]!.replace('type: object\n', 'type: object\ntitle: Bank transfer\n');
    const r2 = await check(g);
    const ids = (r: typeof r1) => r.findings.filter((x) => ['IS-012', 'SC-013'].includes(x.rule)).map((x) => x.id).sort();
    expect(ids(r1).length).toBe(2);
    expect(ids(r2)).toEqual(ids(r1));
    const lines = (r: typeof r1) => r.findings.filter((x) => x.rule === 'SC-013').map((x) => x.location.range?.startLine);
    expect(lines(r2)).not.toEqual(lines(r1));
  });
});
