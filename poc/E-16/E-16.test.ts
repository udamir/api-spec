import { describe, it, expect, afterAll } from 'vitest';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocument } from 'yaml';
import { splitHeader } from '../../src/yaml/header.ts';
import { fixCommand } from '../../src/cli/commands/fix.ts';
import { loadPatchSpec, patchCommand } from '../../src/cli/commands/patch.ts';
import { checkCommand } from '../../src/cli/commands/check.ts';
import { planFixes } from '../../src/lint/fix.ts';
import { runCheck } from '../../src/lint/check.ts';
import { buildTxnPlan, type TxnPlan } from '../../src/txn/plan.ts';
import { runTransaction, type TxnResult } from '../../src/txn/transaction.ts';
import { recoverTransactions, TXN_DIR, type FsOps, realFs } from '../../src/txn/journal.ts';
import { loadGate } from '../../src/txn/gate.ts';
import type { Report } from '../../src/report/envelope.ts';
import type { ExecuteOutput } from '../../src/cli/txnCommand.ts';
import { measure, note, rmDir, tempDir, copyDir } from '../lib.ts';
import { A, digest, files, fsTree, readAll, runCli, writeFiles } from '../E-13/helpers.ts';

const dirs: string[] = [];
const tmp = () => { const d = tempDir('apicli-e16-'); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmDir(d); });
const gateAvailable = !!(await loadGate());
const NONE = { engine: 'none' as const };

function fixture(mut: (f: Record<string, string>) => void = () => {}): string {
  const f = files();
  mut(f);
  const d = tmp();
  writeFiles(d, f);
  return d;
}
/** Non-canonical key order (NM-002): reverse the top-level keys, keep the link header. */
function unorder(text: string): string {
  const { header, body } = splitHeader(text);
  const doc = parseDocument(body);
  (doc.contents as { items: unknown[] }).items.reverse();
  const head = text.slice(0, text.length - body.length);
  void header;
  return head + doc.toString({ lineWidth: 0 });
}
const out = (r: ExecuteOutput | { report: Report }) => r as ExecuteOutput;
const byRule = (r: Report, rule: string) => r.findings.filter((f) => f.rule === rule);

describe('E-16 fix transaction, crash safety and apicli patch', () => {
  it('TC-E16-01 NM-002 fix on 20 files: applied and idempotent', async () => {
    const canonical = files();
    const targets = Object.keys(canonical).filter((p) => p.startsWith('api/') && (p.includes('/schemas/') || p.endsWith('operation.yaml') || p.includes('/shared/'))).sort().slice(0, 20);
    expect(targets.length).toBe(20);
    const d = fixture((f) => { for (const p of targets) f[p] = unorder(f[p]!); });
    const before = await checkCommand(d, { ...NONE, asOf: '2026-06-01' }, ['check']);
    expect(new Set(byRule(before, 'NM-002').map((x) => x.location.file)).size).toBe(20);
    expect(before.exitCode).toBe(5);
    const r = out(await fixCommand(d, { write: true, ...NONE, asOf: '2026-06-01' }, ['fix', '--write']));
    expect(r.txn.status).toBe('applied');
    expect(r.report.applied?.length).toBe(20);
    expect(byRule(r.report, 'NM-002')).toEqual([]);
    for (const p of targets) expect(readFileSync(join(d, p), 'utf8')).toBe(canonical[p]);
    if (gateAvailable) expect(r.txn.gate?.ok).toBe(true);
    const again = out(await fixCommand(d, { plan: true, ...NONE }, ['fix', '--plan']));
    expect(again.report.plan).toEqual([]);
  });

  const tenantFixture = () => fixture((f) => {
    const old = A('shared/types/TenantId.yaml');
    const enc = A('shared/types/Tenant%49d.yaml');
    delete f[old];
    f[enc] = '# apispectree:copy ../../operations/v1GetOrder/schemas/V1GetOrderTenant.yaml\n# apispectree:copy ../../operations/v1ListOrders/schemas/V1ListOrdersTenant.yaml\ntype: string\npattern: ^[a-z0-9-]{3,40}$\n';
    for (const p of Object.keys(f)) f[p] = f[p]!.replaceAll('shared/types/TenantId.yaml', 'shared/types/Tenant%49d.yaml');
    const on = A('operations/onOrderCreated/operation.yaml');
    f[on] = f[on]!.replace('summary: Order created\n', 'summary: Order created\nparameters:\n  - name: X-Tenant-Id\n    in: header\n    required: true\n    schema:\n      $ref: ../../shared/types/Tenant%49d.yaml\n');
    const ev = A('operations/onOrderCreated/schemas/OnOrderCreatedEvent.yaml');
    f[ev] = f[ev]!.replace('  status:\n', '  tenant:\n    $ref: ../../../shared/types/Tenant%49d.yaml\n  status:\n');
    f[A('operations/v1GetOrder/schemas/V1GetOrderTenant.yaml')] = '# apispectree:copy-of ../../../shared/types/Tenant%49d.yaml\ntype: string\npattern: ^[a-z0-9-]{3,40}$\n';
    f[A('operations/v1ListOrders/schemas/V1ListOrdersTenant.yaml')] = '# apispectree:copy-of ../../../shared/types/Tenant%49d.yaml\ntype: string\npattern: ^[a-z0-9-]{3,40}$\n';
  });

  it('TC-E16-02 TR-003 rename with 5 inbound references and 2 link comments: all rewritten; gate planned passes', async () => {
    const d = tenantFixture();
    const t = await fsTree(d);
    const inbound = [...t.files.values()].filter((f) => f.text.includes('Tenant%49d.yaml') && !f.path.endsWith('Tenant%49d.yaml'));
    expect(inbound.map((f) => (f.text.match(/\$ref: [^\n]*Tenant%49d\.yaml/g) ?? []).length).reduce((a, b) => a + b, 0)).toBe(5);
    expect(inbound.map((f) => (f.text.match(/# apispectree:copy-of [^\n]*Tenant%49d\.yaml/g) ?? []).length).reduce((a, b) => a + b, 0)).toBe(2);
    const r = out(await fixCommand(d, { write: true, only: 'TR-003', ...NONE }, ['fix']));
    expect(r.txn.status).toBe('applied');
    expect(r.report.planned?.map((p) => p.type)).toEqual(['relocation']);
    const all = readAll(d);
    expect(Object.keys(all).some((p) => p.includes('%49d'))).toBe(false);
    expect(Object.values(all).some((t2) => t2.includes('%49d'))).toBe(false);
    expect(all['api/shared/types/TenantId.yaml']).toContain('# apispectree:copy ../../operations/v1GetOrder/schemas/V1GetOrderTenant.yaml');
    expect(all['api/operations/v1GetOrder/schemas/V1GetOrderTenant.yaml']).toMatch(/^# apispectree:copy-of \.\.\/\.\.\/\.\.\/shared\/types\/TenantId\.yaml/);
    expect(r.report.findings.filter((x) => ['TR-003', 'RF-002', 'IS-013'].includes(x.rule))).toEqual([]);
    expect(r.report.data).toMatchObject({ transaction: { status: 'applied' } });
    if (gateAvailable) { expect(r.txn.gate?.mode).toBe('planned'); expect(r.txn.gate?.ok).toBe(true); }
  });

  it('TC-E16-03 TR-006 spelling, SC-011 and IS-013 paired-line fixes applied; preserve passes', async () => {
    const d = fixture((f) => {
      const req = A('operations/v1CreateOrder/schemas/V1CreateOrderRequest.yaml');
      f[req] = f[req]!.replace('$ref: ./V1CreateOrderCustomer.yaml', "$ref: '#/components/schemas/V1CreateOrderCustomer'");
      const pay = A('operations/v1CreateOrder/schemas/V1CreateOrderPayment.yaml');
      f[pay] = f[pay]!.replace('    card: ./V1CreateOrderPaymentCard.yaml\n', '');
      const origin = A('operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml');
      f[origin] = f[origin]!.replace('# apispectree:copy ../../v1ListOrders/schemas/V1ListOrdersCustomer.yaml\n', '');
    });
    const before = await checkCommand(d, NONE, ['check']);
    expect(before.findings.map((x) => x.rule).filter((x) => x !== 'IS-006').sort()).toEqual(['IS-013', 'SC-011', 'TR-006']);
    const r = out(await fixCommand(d, { write: true, ...NONE }, ['fix', '--write']));
    expect(r.txn.status).toBe('applied');
    expect(r.report.findings.filter((x) => x.rule !== 'IS-006')).toEqual([]);
    expect(r.report.exitCode).toBe(0);
    const pay = A('operations/v1CreateOrder/schemas/V1CreateOrderPayment.yaml');
    const expected = files();
    // the implicit value (the component name) becomes explicit: the wire value is kept
    expected[pay] = expected[pay]!.replace('    card: ./V1CreateOrderPaymentCard.yaml\n', '').replace('  mapping:\n', '  mapping:\n    V1CreateOrderPaymentCard: ./V1CreateOrderPaymentCard.yaml\n');
    expect(readAll(d)).toEqual(expected);
    if (gateAvailable) { expect(r.txn.gate?.mode).toBe('preserve'); expect(r.txn.gate?.ok).toBe(true); }
  });

  it('TC-E16-04 GR-003 extraction: new name is a planned change with a breaking note; planned passes', async () => {
    const d = fixture((f) => {
      const on = A('operations/onOrderCreated/operation.yaml');
      f[on] = f[on]!.replace('responses:\n  "200":\n    description: Received\n', "responses:\n  '200':\n    description: Received\n    content:\n      application/json:\n        schema:\n          type: object\n          properties:\n            a:\n              type: string\n            b:\n              type: string\n            c:\n              type: string\n            d:\n              type: string\n            e:\n              type: string\n            f:\n              $ref: ../../shared/types/Uuid.yaml\n");
    });
    const before = await checkCommand(d, NONE, ['check']);
    expect(byRule(before, 'GR-003').length).toBe(1);
    const plain = out(await fixCommand(d, { plan: true, ...NONE }, ['fix', '--plan']));
    expect(plain.report.plan).toEqual([]); // opt-in
    const r = out(await fixCommand(d, { write: true, only: 'GR-003', ...NONE }, ['fix', '--write', '--only', 'GR-003']));
    expect(r.txn.status).toBe('applied');
    expect(r.report.planned).toEqual([{ type: 'extraction', detail: { type: 'extraction', source: { file: A('operations/onOrderCreated/operation.yaml'), pointer: '/responses/200/content/application~1json/schema' }, name: 'OnOrderCreatedResponse', file: A('operations/onOrderCreated/schemas/OnOrderCreatedResponse.yaml') } }]);
    expect(r.report.data).toMatchObject({ newNames: ['OnOrderCreatedResponse'], breaking: 'new public model names are breaking for generated clients' });
    const all = readAll(d);
    expect(all['api/operations/onOrderCreated/schemas/OnOrderCreatedResponse.yaml']).toContain('$ref: ../../../shared/types/Uuid.yaml');
    expect(all['api/operations/onOrderCreated/operation.yaml']).toContain('$ref: ./schemas/OnOrderCreatedResponse.yaml');
    if (gateAvailable) { expect(r.txn.gate?.mode).toBe('planned'); expect(r.txn.gate?.ok).toBe(true); }
  });

  async function nm002Plan(d: string) {
    const t = await fsTree(d);
    const before = await runCheck(t, NONE);
    const p = await planFixes(t, {}, NONE);
    const plan = await buildTxnPlan(t, t.store, p.plans, 'preserve');
    return { t, before, plan };
  }
  const txn = (d: string, x: Awaited<ReturnType<typeof nm002Plan>>, extra: Partial<Parameters<typeof runTransaction>[0]> = {}): Promise<TxnResult> =>
    runTransaction({ root: d, command: 'fix', plan: x.plan, before: x.t, beforeFindings: x.before.findings, check: (tt) => runCheck(tt, NONE), write: true, ...extra });

  it.skipIf(!gateAvailable)('TC-E16-05 injected unplanned change: preserve gate aborts with NM-008 and the first differing pointer; tree unchanged', async () => {
    const op = A('operations/v1GetOrder/operation.yaml');
    const d = fixture((f) => { f[op] = unorder(f[op]!); });
    const x = await nm002Plan(d);
    const dig = await digest(d);
    const staged = x.plan.writes.get(op)!;
    x.plan.writes.set(op, staged.replace('summary: Get an order', 'summary: Get an order (changed)'));
    const r = await txn(d, x);
    expect(r.status).toBe('aborted');
    expect(r.conditions).toEqual(['internal']);
    expect(r.findings[0]!.rule).toBe('NM-008');
    expect(r.findings[0]!.actual).toMatchObject({ kind: 'operation' });
    expect(String((r.findings[0]!.actual as { afterPointer?: string }).afterPointer)).toMatch(/summary$/);
    expect(await digest(d)).toBe(dig);
  });

  it('TC-E16-06 a plan with a rename in preserve mode is refused before staging', async () => {
    const d = fixture();
    const x = await nm002Plan(d);
    const plan: TxnPlan = { ...x.plan, ops: [{ id: 'op-0001', action: 'rename', files: [], resolves: [], planned: [{ type: 'rename', kind: 'schema', from: 'Uuid', to: 'Guid' }] }] };
    const r = await txn(d, { ...x, plan });
    expect(r.status).toBe('refused');
    expect(r.reason).toMatch(/gate mode preserve does not allow: rename/);
    expect(r.after).toBeUndefined(); // nothing was staged
  });

  it('TC-E16-07 input modified between planning and apply: stale-input abort, exit 2, tree unchanged', async () => {
    const op = A('operations/v1GetOrder/operation.yaml');
    const other = A('shared/types/Uuid.yaml');
    const d = fixture((f) => { f[op] = unorder(f[op]!); });
    const opBefore = readFileSync(join(d, op), 'utf8');
    const r = out(await fixCommand(d, { write: true, ...NONE }, ['fix', '--write'], { beforeStaleCheck: () => writeFileSync(join(d, other), 'type: string\nformat: uuid\nmaxLength: 36\n') }));
    expect(r.txn.status).toBe('aborted');
    expect(r.report.exitCode).toBe(2);
    expect(r.report.exitReason).toBe('config');
    expect(r.report.findings.filter((x) => x.message.template === 'stale-input').length).toBe(1);
    expect(readFileSync(join(d, op), 'utf8')).toBe(opBefore);
    expect(existsSync(join(d, TXN_DIR))).toBe(false);
  });

  it('TC-E16-08 a new blocking finding introduced by a fix aborts with exit 4', async () => {
    const op = A('operations/v1GetOrder/operation.yaml');
    const d = fixture((f) => { f[op] = unorder(f[op]!); });
    const x = await nm002Plan(d);
    const dig = await digest(d);
    x.plan.writes.set(op, x.plan.writes.get(op)!.replace('./schemas/V1GetOrderResponse.yaml', './schemas/Gone.yaml'));
    const r = await txn(d, x);
    expect(r.status).toBe('aborted');
    expect(r.conditions).toEqual(['internal']);
    expect(r.findings.map((f) => f.rule)).toEqual(['RF-002']);
    expect(await digest(d)).toBe(dig);
  });

  const BOUNDARIES = ['txn-prepared', 'txn-backup', 'txn-applying', 'txn-op-0-written', 'txn-op-0', 'txn-op-1-written', 'txn-op-1', 'txn-op-2', 'txn-committed', 'txn-cleaned'];
  const ITER = Number(process.env.APICLI_CRASH_ITERATIONS ?? 20);

  it('TC-E16-09 SIGKILL at each step boundary: the next command recovers to the before or after digest', async () => {
    const canonical = files();
    const scramblable = Object.keys(canonical).filter((p) => p.includes('/schemas/')).sort();
    const afterDigestDir = fixture();
    const afterDigest = await digest(afterDigestDir);
    const stats: Record<string, { runs: number; before: number; after: number; recoveredReports: number }> = {};
    let mixed = 0;
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const template = tmp();
    for (const b of BOUNDARIES) {
      const s = (stats[b] = { runs: 0, before: 0, after: 0, recoveredReports: 0 });
      for (let i = 0; i < ITER; i++) {
        // random subset of 3–5 files to fix, random order of choice
        const n = 3 + Math.floor(rnd() * 3);
        const pick = [...scramblable].sort(() => rnd() - 0.5).slice(0, n);
        const d = join(template, `${b}-${i}`);
        mkdirSync(d, { recursive: true });
        const f = files();
        for (const p of pick) f[p] = unorder(f[p]!);
        writeFiles(d, f);
        const beforeDigest = await digest(d);
        const k = await runCli(['fix', d, '--write', '--engine', 'none', '--report', 'json'], { killAt: b });
        expect(k.paused, `${b}#${i} paused`).toBe(b);
        expect(k.signal).toBe('SIGKILL');
        s.runs++;
        // the next writing command recovers first (CLI for the first iteration, library afterwards)
        let rep: Report;
        if (i === 0) {
          const c = await runCli(['fix', d, '--plan', '--engine', 'none', '--report', 'json']);
          rep = JSON.parse(c.stdout) as Report;
          if (rep.exitReason === 'recovered-transaction') expect(c.code).toBe(4);
        } else rep = out(await fixCommand(d, { plan: true, ...NONE }, ['fix', '--plan'])).report;
        const dg = await digest(d);
        if (dg === beforeDigest) s.before++; else if (dg === afterDigest) s.after++; else mixed++;
        if (rep.exitReason === 'recovered-transaction') { s.recoveredReports++; expect(rep.recovered?.[0]?.action).toBe('rolled-back'); }
        expect(existsSync(join(d, TXN_DIR, '..', 'txn')) && readdirSync(join(d, TXN_DIR)).length).toBeFalsy();
        rmDir(d);
      }
    }
    measure('E-16', 'crashRuns', { iterationsPerBoundary: ITER, boundaries: BOUNDARIES.length, total: ITER * BOUNDARIES.length, mixedStates: mixed, perBoundary: stats });
    expect(mixed).toBe(0);
    // applying-state kills are rolled back and reported; prepared-state kills are discarded silently; committed ones finish
    for (const b of ['txn-applying', 'txn-op-0-written', 'txn-op-0', 'txn-op-1', 'txn-op-2']) expect(stats[b]!.before).toBe(ITER);
    for (const b of ['txn-committed', 'txn-cleaned']) expect(stats[b]!.after).toBe(ITER);
    for (const b of ['txn-prepared', 'txn-backup']) { expect(stats[b]!.before).toBe(ITER); expect(stats[b]!.recoveredReports).toBe(0); }
    note('E-16', `Crash safety: ${ITER} SIGKILL runs per boundary at ${BOUNDARIES.length} boundaries (${ITER * BOUNDARIES.length} runs, DD asks 100 per boundary; raise APICLI_CRASH_ITERATIONS in CI); zero mixed-state trees. Kills in state applying are rolled back and reported as recovered-transaction (exit 4); prepared is discarded; committed finishes.`);
  }, 900_000);

  it.skip('TC-E16-09b taskkill /F at each step boundary on Windows (pending: Windows runner)', () => {});

  it('TC-E16-10 journal in prepared state: deleted, no rollback needed', async () => {
    const d = fixture();
    const dig = await digest(d);
    const jd = join(d, TXN_DIR, 'abc');
    mkdirSync(join(jd, 'backup'), { recursive: true });
    writeFileSync(join(jd, 'journal.json'), JSON.stringify({ schema: 'apispectree-txn/1', txnId: 'abc', command: 'fix', gate: 'preserve', state: 'prepared', ops: [{ i: 0, action: 'update', path: A('shared/types/Uuid.yaml'), before: 'x', after: 'y', backup: 'backup/0' }], done: [] }));
    const rec = recoverTransactions(d);
    expect(rec).toEqual([{ txnId: 'abc', command: 'fix', state: 'prepared', action: 'discarded', files: [] }]);
    expect(existsSync(join(d, TXN_DIR))).toBe(false);
    expect(await digest(d)).toBe(dig);
  });

  it('TC-E16-11 locked file during rename (simulated EBUSY/EPERM): retries, then rollback if still locked', async () => {
    const op = A('operations/v1GetOrder/operation.yaml');
    const locking = (failures: number, code: 'EBUSY' | 'EPERM'): FsOps & { calls: number } => {
      const o = { calls: 0, writeFileSync: realFs.writeFileSync, rename(a: string, b: string) { if (a.endsWith('.apispectree-tmp') && o.calls++ < failures) throw Object.assign(new Error(code), { code }); realFs.rename(a, b); } };
      return o;
    };
    const d1 = fixture((f) => { f[op] = unorder(f[op]!); });
    const x1 = await nm002Plan(d1);
    const fs1 = locking(3, 'EBUSY');
    const r1 = await txn(d1, x1, { hooks: { fs: fs1 } });
    expect(r1.status).toBe('applied');
    expect(r1.retries).toBe(3);
    const d2 = fixture((f) => { f[op] = unorder(f[op]!); });
    const dig = await digest(d2);
    const x2 = await nm002Plan(d2);
    const r2 = await txn(d2, x2, { hooks: { fs: locking(1e9, 'EPERM'), retryMs: 300 } });
    expect(r2.status).toBe('aborted');
    expect(r2.reason).toMatch(/rolled back/);
    expect(await digest(d2)).toBe(dig);
    expect(existsSync(join(d2, TXN_DIR, r2.txnId!))).toBe(false);
  });

  it.skip('TC-E16-11b real file lock by another process on Windows (pending: Windows runner)', () => {});

  const PATCH_CASES: Record<string, (f: Record<string, string>) => void> = {
    'NM-002': (f) => { const p = A('shared/types/Email.yaml'); f[p] = unorder(f[p]!); },
    'TR-006': (f) => { const p = A('operations/v1CreateOrder/schemas/V1CreateOrderRequest.yaml'); f[p] = f[p]!.replace('$ref: ./V1CreateOrderPayment.yaml', "$ref: '#/components/schemas/V1CreateOrderPayment'"); },
    'TR-012': (f) => { const p = A('operations/v1GetOrder/operation.yaml'); f[p] = f[p]!.replace('summary: Get an order\n', 'operationId: v1GetOrder\nsummary: Get an order\n'); },
    'SC-011': (f) => { const p = A('operations/v1CreateOrder/schemas/V1CreateOrderPayment.yaml'); f[p] = f[p]!.replace('    bank: ./V1CreateOrderPaymentBank.yaml\n', ''); },
    'IS-013': (f) => { const p = A('operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml'); f[p] = f[p]!.replace('# apispectree:copy ../../v1GetOrder/schemas/V1GetOrderCustomer.yaml\n', ''); },
  };

  it('TC-E16-12 for each fix: exported patch via apicli patch and fix --write give byte-identical results', async () => {
    const results: Record<string, boolean> = {};
    for (const [rule, mut] of Object.entries(PATCH_CASES)) {
      const a = fixture(mut);
      const b = fixture(mut);
      const fx = out(await fixCommand(a, { write: true, only: rule, ...NONE }, ['fix']));
      expect(fx.txn.status, rule).toBe('applied');
      const rep = await checkCommand(b, NONE, ['check', '--report', 'json']);
      const repFile = join(b, 'check.json');
      writeFileSync(repFile, JSON.stringify(rep));
      const targets = byRule(rep, rule);
      expect(targets.length, rule).toBe(1);
      const spec = loadPatchSpec(undefined, undefined, { fromReport: repFile, finding: targets[0]!.id });
      const pr = out(await patchCommand(b, spec, { write: true, ...NONE }, ['patch']));
      expect(pr.txn.status, rule).toBe('applied');
      results[rule] = JSON.stringify(readAll(a, 'api')) === JSON.stringify(readAll(b, 'api'));
      expect(readAll(b, 'api'), rule).toEqual(readAll(a, 'api'));
    }
    measure('E-16', 'patchEqualsFix', results);
  });

  it('TC-E16-13 a patch on a file changed since the report is refused with exit 2', async () => {
    const d = fixture(PATCH_CASES['SC-011']!);
    const rep = await checkCommand(d, NONE, ['check']);
    const f = byRule(rep, 'SC-011')[0]!;
    writeFileSync(join(d, 'check.json'), JSON.stringify(rep));
    const p = join(d, f.location.file!);
    writeFileSync(p, readFileSync(p, 'utf8') + 'title: edited\n');
    const r = await patchCommand(d, loadPatchSpec(undefined, undefined, { fromReport: join(d, 'check.json'), finding: f.id }), { write: true, ...NONE }, ['patch']);
    expect(r.report.exitCode).toBe(2);
    expect(r.report.data).toMatchObject({ refused: 'file-changed' });
    const cli = await runCli(['patch', '--from-report', join(d, 'check.json'), '--finding', f.id, '--write', '--dir', d, '--engine', 'none']);
    expect(cli.code).toBe(2);
    expect(cli.stderr).toMatch(/changed since the report was produced; re-run apicli check/);
  });

  it('TC-E16-14 a patch with a failing test operation is aborted', async () => {
    const d = fixture();
    const file = A('shared/types/Uuid.yaml');
    const before = readFileSync(join(d, file), 'utf8');
    const r = await patchCommand(d, { file, ops: [{ op: 'test', path: '/format', value: 'date' }, { op: 'replace', path: '/format', value: 'uri' }] }, { write: true, ...NONE }, ['patch']);
    expect(r.report.exitCode).toBe(2);
    expect(r.report.data).toMatchObject({ aborted: 'test-failed' });
    expect(readFileSync(join(d, file), 'utf8')).toBe(before);
  });

  it('TC-E16-15 the patch report lists resolved and remaining findings by fingerprint', async () => {
    const d = fixture((f) => { PATCH_CASES['SC-011']!(f); PATCH_CASES['TR-012']!(f); });
    const rep = await checkCommand(d, NONE, ['check']);
    const sc = byRule(rep, 'SC-011')[0]!;
    const tr = byRule(rep, 'TR-012')[0]!;
    writeFileSync(join(d, 'check.json'), JSON.stringify(rep));
    const r = out(await patchCommand(d, loadPatchSpec(undefined, undefined, { fromReport: join(d, 'check.json'), finding: sc.id }), { write: true, ...NONE }, ['patch']));
    expect(r.report.resolved).toEqual([sc.id]);
    expect(r.report.remaining).toContain(tr.id);
    expect(r.report.remaining).not.toContain(sc.id);
    expect(r.txn.gate).toBeUndefined(); // no gate for patch
  });
});

void copyDir;
