import { describe, it, expect, afterAll } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newCommand } from '../../src/cli/commands/new.ts';
import { moveCommand } from '../../src/cli/commands/move.ts';
import { templateDiffCommand } from '../../src/cli/commands/template.ts';
import { templateDiff } from '../../src/scaffold/templateDiff.ts';
import { loadGate } from '../../src/txn/gate.ts';
import type { ExecuteOutput } from '../../src/cli/txnCommand.ts';
import type { Report } from '../../src/report/envelope.ts';
import { rmDir, tempDir } from '../lib.ts';
import { A, digest, files, fsTree, readAll, writeFiles } from '../E-13/helpers.ts';

const dirs: string[] = [];
const tmp = () => { const d = tempDir('apicli-e17-'); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmDir(d); });
const gateAvailable = !!(await loadGate());
const NONE = { engine: 'none' as const };
const out = (r: ExecuteOutput | { report: Report }) => r as ExecuteOutput;

const TEMPLATE = {
  [A('templates/default/operation.yaml')]: [
    "summary: 'Operation {{opId}}'",
    "description: 'Keep \\{{literal}} braces'",
    'parameters:',
    '  - name: X-Tenant-Id',
    '    in: header',
    '    required: true',
    '    schema:',
    '      $ref: ../../shared/types/TenantId.yaml',
    'responses:',
    "  '200':",
    "    description: '{{Op}} result'",
    '    content:',
    '      application/json:',
    '        schema:',
    "          $ref: './schemas/{{Op}}Response.yaml'",
    "  '404':",
    '    description: Not found',
    '    content:',
    '      application/json:',
    '        schema:',
    '          $ref: ../../shared/errors/Error.yaml',
    '',
  ].join('\n'),
  [A('templates/default/schemas/{{Op}}Response.yaml')]: [
    'type: object',
    "description: 'Result of {{opId}}'",
    'properties:',
    "  '{{opId}}Ref':",
    '    type: string',
    '  count:',
    '    type: integer',
    '    minimum: 0',
    '',
  ].join('\n'),
};

function fixture(extra: Record<string, string | null> = {}): string {
  const f = { ...files(), ...TEMPLATE } as Record<string, string>;
  for (const [k, v] of Object.entries(extra)) { if (v === null) delete f[k]; else f[k] = v; }
  const d = tmp();
  writeFiles(d, f);
  return d;
}

describe('E-17 scaffolding: new, --copy-from, move, templates', () => {
  it('TC-E17-01 new from a template: placeholders substituted in file names, keys and values; markers first', async () => {
    const d = fixture();
    const r = out(await newCommand(d, 'v1GetInvoice', { route: 'GET /api/v1/orders/{orderId}/invoice', template: 'default', ...NONE }, ['new']));
    expect(r.txn.status).toBe('applied');
    const all = readAll(d);
    const opText = all['api/operations/v1GetInvoice/operation.yaml']!;
    expect(opText.split('\n')[0]).toBe('x-apispectree-route: GET /api/v1/orders/{orderId}/invoice');
    expect(opText).toContain('summary: Operation v1GetInvoice');
    expect(opText).toContain('description: V1GetInvoice result');
    expect(opText).toContain('$ref: ./schemas/V1GetInvoiceResponse.yaml');
    expect(opText).toContain('$ref: ../../shared/types/TenantId.yaml');
    expect(opText).toMatch(/- x-apispectree-template: default\/operation.yaml#\/parameters\/0\n {4}name: X-Tenant-Id/);
    expect(opText).toMatch(/"200":\n {4}x-apispectree-template: default\/operation.yaml#\/responses\/200\n/);
    const sch = all['api/operations/v1GetInvoice/schemas/V1GetInvoiceResponse.yaml']!;
    expect(sch.split('\n')[0]).toBe('x-apispectree-template: default/schemas/{{Op}}Response.yaml');
    expect(sch).toContain('v1GetInvoiceRef:');
    expect(sch).toContain('description: Result of v1GetInvoice');
    expect(r.report.planned?.[0]).toEqual({ type: 'new-operation', detail: { type: 'new-operation', route: 'GET /api/v1/orders/{orderId}/invoice', operationId: 'v1GetInvoice', names: ['V1GetInvoiceResponse'] } });
    if (gateAvailable) { expect(r.txn.gate?.mode).toBe('additive'); expect(r.txn.gate?.ok).toBe(true); }
    // the new operation passes check
    expect(r.report.findings.filter((x) => x.level === 'E' || x.level === 'N')).toEqual([]);
  });

  it('TC-E17-02 a template value with \\{{literal}} is written as {{literal}}', async () => {
    const d = fixture();
    await newCommand(d, 'v1GetInvoice', { route: 'GET /api/v1/invoices/{id}', template: 'default', ...NONE }, ['new']);
    const opText = readFileSync(join(d, 'api/operations/v1GetInvoice/operation.yaml'), 'utf8');
    expect(opText).toContain('description: Keep {{literal}} braces');
    expect(opText).not.toContain('\\{{');
  });

  it('TC-E17-03 new with an existing route or a case-colliding operationId: TR-010 / TR-004, nothing written', async () => {
    const d = fixture();
    const dig = await digest(d);
    const a = await newCommand(d, 'v1FetchOrder', { route: 'GET /api/v1/orders/{id}', ...NONE }, ['new']);
    expect(a.report.findings.map((x) => x.rule)).toEqual(['TR-010']);
    expect(a.report.exitCode).toBe(1);
    const b = await newCommand(d, 'V1GetOrder', { route: 'GET /api/v2/orders/{id}', ...NONE }, ['new']);
    expect(b.report.findings.map((x) => x.rule)).toEqual(['TR-004']);
    expect(await digest(d)).toBe(dig);
  });

  it('TC-E17-04 --copy-from a copy with a nested local reference: renamed, rewritten, linked to the group origin, back-links added', async () => {
    const list = A('operations/v1ListOrders/schemas/V1ListOrdersCustomer.yaml');
    const addr = A('operations/v1ListOrders/schemas/V1ListOrdersCustomerAddress.yaml');
    const f = files();
    const d = fixture({
      [list]: f[list]!.replace('  email:\n', '  address:\n    $ref: ./V1ListOrdersCustomerAddress.yaml\n  email:\n'),
      [addr]: 'type: object\nproperties:\n  city:\n    type: string\n',
    });
    const r = out(await newCommand(d, 'v1GetInvoice', { route: 'GET /api/v1/invoices/{id}', copyFrom: ['v1ListOrders/V1ListOrdersCustomer'], ...NONE }, ['new']));
    expect(r.txn.status).toBe('applied');
    const all = readAll(d);
    const c = all['api/operations/v1GetInvoice/schemas/V1GetInvoiceCustomer.yaml']!;
    expect(c.split('\n')[0]).toBe('# apispectree:copy-of ../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml');
    expect(c).toContain('$ref: ./V1GetInvoiceCustomerAddress.yaml');
    expect(c).toContain('$ref: ../../../shared/types/Email.yaml');
    const ca = all['api/operations/v1GetInvoice/schemas/V1GetInvoiceCustomerAddress.yaml']!;
    expect(ca.split('\n')[0]).toBe('# apispectree:copy-of ../../v1ListOrders/schemas/V1ListOrdersCustomerAddress.yaml');
    expect(all['api/operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml']).toContain('# apispectree:copy ../../v1GetInvoice/schemas/V1GetInvoiceCustomer.yaml');
    expect(all['api/operations/v1ListOrders/schemas/V1ListOrdersCustomerAddress.yaml']).toContain('# apispectree:copy ../../v1GetInvoice/schemas/V1GetInvoiceCustomerAddress.yaml');
    expect(r.report.findings.filter((x) => x.rule === 'IS-013')).toEqual([]);
  });

  it('TC-E17-05 --copy-from a non-copy source: the source becomes the origin', async () => {
    const d = fixture();
    const r = out(await newCommand(d, 'v1GetInvoice', { route: 'GET /api/v1/invoices/{id}', copyFrom: ['v1ListOrders/V1ListOrdersResponseItem'], ...NONE }, ['new']));
    expect(r.txn.status).toBe('applied');
    const all = readAll(d);
    expect(all['api/operations/v1GetInvoice/schemas/V1GetInvoiceResponseItem.yaml']!.split('\n')[0]).toBe('# apispectree:copy-of ../../v1ListOrders/schemas/V1ListOrdersResponseItem.yaml');
    expect(all['api/operations/v1ListOrders/schemas/V1ListOrdersResponseItem.yaml']!.split('\n')[0]).toBe('# apispectree:copy ../../v1GetInvoice/schemas/V1GetInvoiceResponseItem.yaml');
    // the nested copy still links to its group origin
    expect(all['api/operations/v1GetInvoice/schemas/V1GetInvoiceCustomer.yaml']!.split('\n')[0]).toBe('# apispectree:copy-of ../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml');
  });

  it.skipIf(!gateAvailable)('TC-E17-06 additive gate rejects a scaffold that edits another operation (injected)', async () => {
    const d = fixture();
    const dig = await digest(d);
    const other = A('operations/v1GetOrder/operation.yaml');
    const r = out(await newCommand(d, 'v1GetInvoice', { route: 'GET /api/v1/invoices/{id}', ...NONE }, ['new'], (p) => ({ ...p, edits: [...p.edits, { kind: 'patch', file: other, ops: [{ op: 'replace', path: '/summary', value: 'Changed by scaffold' }] }] })));
    expect(r.txn.status).toBe('aborted');
    expect(r.txn.findings[0]!.rule).toBe('NM-008');
    expect(r.report.exitCode).toBe(4);
    expect(await digest(d)).toBe(dig);
  });

  it('TC-E17-07 move --name on a schema that is an origin: references, mapping targets and all link lines rewritten', async () => {
    const d = fixture();
    const r = out(await moveCommand(d, 'api/operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml', { name: 'V1CreateOrderBuyer', write: true, ...NONE }, ['move']));
    expect(r.txn.status).toBe('applied');
    const all = readAll(d);
    expect(all['api/operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml']).toBeUndefined();
    expect(all['api/operations/v1CreateOrder/schemas/V1CreateOrderBuyer.yaml']).toMatch(/^# apispectree:copy \.\.\/\.\.\/v1GetOrder/);
    expect(all['api/operations/v1CreateOrder/schemas/V1CreateOrderRequest.yaml']).toContain('$ref: ./V1CreateOrderBuyer.yaml');
    expect(all['api/operations/v1CreateOrder/schemas/V1CreateOrderResponse.yaml']).toContain('$ref: ./V1CreateOrderBuyer.yaml');
    expect(all['api/operations/v1GetOrder/schemas/V1GetOrderCustomer.yaml']!.split('\n')[0]).toBe('# apispectree:copy-of ../../v1CreateOrder/schemas/V1CreateOrderBuyer.yaml');
    expect(all['api/operations/v1ListOrders/schemas/V1ListOrdersCustomer.yaml']!.split('\n')[0]).toBe('# apispectree:copy-of ../../v1CreateOrder/schemas/V1CreateOrderBuyer.yaml');
    expect(r.report.planned).toEqual([{ type: 'rename', detail: { type: 'rename', kind: 'schema', from: 'V1CreateOrderCustomer', to: 'V1CreateOrderBuyer' } }]);
    if (gateAvailable) expect(r.txn.gate?.ok).toBe(true);
    // a discriminator mapping target
    const r2 = out(await moveCommand(d, 'api/operations/v1CreateOrder/schemas/V1CreateOrderPaymentCard.yaml', { name: 'V1CreateOrderPaymentCardV2', write: true, ...NONE }, ['move']));
    expect(r2.txn.status).toBe('applied');
    const pay = readFileSync(join(d, 'api/operations/v1CreateOrder/schemas/V1CreateOrderPayment.yaml'), 'utf8');
    expect(pay).toContain('card: ./V1CreateOrderPaymentCardV2.yaml');
    expect(pay).toContain('- $ref: ./V1CreateOrderPaymentCardV2.yaml');
    expect(r2.report.findings.filter((x) => x.level === 'E')).toEqual([]);
    if (gateAvailable) expect(r2.txn.gate?.ok).toBe(true);
  });

  it('TC-E17-08 move --name on a security scheme rewrites every requirement', async () => {
    const op = A('operations/v1GetOrder/operation.yaml');
    const d = fixture({ [op]: files()[op]!.replace('tags:\n', 'security:\n  - OAuth2:\n      - orders.read\ntags:\n') });
    const r = out(await moveCommand(d, 'api/shared/securitySchemes/OAuth2.yaml', { name: 'OrdersAuth', write: true, ...NONE }, ['move']));
    expect(r.txn.status).toBe('applied');
    const all = readAll(d);
    expect(all['api/shared/securitySchemes/OrdersAuth.yaml']).toBeDefined();
    expect(all['api/openapi.yaml']).toContain('  - OrdersAuth:\n');
    expect(all[op]).toContain('  - OrdersAuth:\n');
    expect(Object.values(all).some((t) => t.includes('OAuth2'))).toBe(false);
    if (gateAvailable) expect(r.txn.gate?.ok).toBe(true);
  });

  it('TC-E17-09 move on an operation with links.*.operationId and --cascade: folder, links and <Op> schemas renamed', async () => {
    const d = fixture();
    const r = out(await moveCommand(d, 'operations/v1GetOrder', { name: 'v1FetchOrder', cascade: true, write: true, ...NONE }, ['move']));
    expect(r.txn.status).toBe('applied');
    const all = readAll(d);
    expect(Object.keys(all).filter((p) => p.includes('v1GetOrder'))).toEqual([]);
    expect(Object.keys(all).filter((p) => p.startsWith('api/operations/v1FetchOrder/')).sort()).toEqual([
      'api/operations/v1FetchOrder/operation.yaml', 'api/operations/v1FetchOrder/schemas/V1FetchOrderCustomer.yaml', 'api/operations/v1FetchOrder/schemas/V1FetchOrderResponse.yaml',
    ]);
    expect(all['api/operations/v1CreateOrder/operation.yaml']).toContain('operationId: v1FetchOrder');
    expect(all['api/operations/v1FetchOrder/schemas/V1FetchOrderResponse.yaml']).toContain('$ref: ./V1FetchOrderCustomer.yaml');
    expect(all['api/operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml']).toContain('# apispectree:copy ../../v1FetchOrder/schemas/V1FetchOrderCustomer.yaml');
    expect(r.report.planned?.map((p) => (p.detail as { kind: string; to: string }).to)).toEqual(['v1FetchOrder', 'V1FetchOrderCustomer', 'V1FetchOrderResponse']);
    expect(r.report.findings.filter((x) => x.level === 'E')).toEqual([]);
    if (gateAvailable) { expect(r.txn.gate?.mode).toBe('planned'); expect(r.txn.gate?.ok).toBe(true); }
  });

  it('TC-E17-10 template diff after editing the template: differences per marked node', async () => {
    const d = fixture();
    await newCommand(d, 'v1GetInvoice', { route: 'GET /api/v1/invoices/{id}', template: 'default', ...NONE }, ['new']);
    expect(templateDiff(await fsTree(d))).toEqual([]);
    const tp = join(d, 'api/templates/default/operation.yaml');
    writeFileSync(tp, readFileSync(tp, 'utf8').replace('description: Not found', 'description: Resource not found'));
    const sp = join(d, 'api/templates/default/schemas/{{Op}}Response.yaml');
    writeFileSync(sp, readFileSync(sp, 'utf8').replace('minimum: 0', 'minimum: 1'));
    const entries = templateDiff(await fsTree(d));
    expect(entries.map((e) => [e.file, e.pointer, e.part])).toEqual([
      ['api/operations/v1GetInvoice/operation.yaml', '/responses/404', 'default/operation.yaml#/responses/404'],
      ['api/operations/v1GetInvoice/schemas/V1GetInvoiceResponse.yaml', '', 'default/schemas/{{Op}}Response.yaml'],
    ]);
    expect(entries[0]!.diff).toContain('-description: Resource not found\n+description: Not found');
    expect(entries[1]!.diff).toContain('-    minimum: 1\n+    minimum: 0');
    const rep = await templateDiffCommand(d, ['v1GetInvoice'], ['template', 'diff']);
    expect((rep.data as { templateDiff: unknown[] }).templateDiff.length).toBe(2);
  });
});
