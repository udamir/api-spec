import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkCommand } from '../../src/cli/commands/check.ts';
import { UsageError } from '../../src/cli/context.ts';
import { renderJson } from '../../src/report/render.ts';
import { runCheck } from '../../src/lint/check.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { MemoryStore } from '../../src/store/store.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import type { Report } from '../../src/report/envelope.ts';
import { PRIMARY_ENGINE } from '../../src/lint/runner.ts';
import { measure, note, rmDir, tempDir, REPO_ROOT } from '../lib.ts';
import { A, files, runCli, writeFiles } from '../E-13/helpers.ts';

const dirs: string[] = [];
const tmp = () => { const d = tempDir('apicli-e15-'); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmDir(d); });

function g(dir: string, args: string[], date?: string): string {
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@test.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@test.invalid', ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) };
  return execFileSync('git', args, { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
function repo(f: Record<string, string> = files(), date = '2026-03-01T10:00:00Z'): string {
  const d = tmp();
  g(d, ['init', '-q', '-b', 'main']);
  writeFiles(d, f);
  g(d, ['add', '-A']);
  g(d, ['commit', '-q', '-m', 'init'], date);
  return d;
}
const NOENGINE = { engine: 'none' as const };
const run = (dir: string, o: Record<string, unknown> = {}) => checkCommand(dir, { ...NOENGINE, ...o }, ['check']);

describe('E-15 reference date, changed-file scope and cache', () => {
  it('TC-E15-01 --as-of is used with source option', async () => {
    const r = await run(repo(), { asOf: '2026-01-01' });
    expect(r.asOf).toEqual({ date: '2026-01-01T00:00:00.000Z', source: 'option' });
  });

  it('TC-E15-02 normal commit: HEAD committer date', async () => {
    const r = await run(repo(files(), '2026-03-01T10:00:00Z'));
    expect(r.asOf).toEqual({ date: '2026-03-01T10:00:00.000Z', source: 'head' });
  });

  it('TC-E15-03 merge commit later than both parents: latest parent date', async () => {
    const d = repo(files(), '2026-02-01T00:00:00Z');
    g(d, ['checkout', '-q', '-b', 'feature']);
    writeFileSync(join(d, 'api/shared/types/Uuid.yaml'), 'type: string\nformat: uuid\nmaxLength: 36\n');
    g(d, ['commit', '-q', '-am', 'feature'], '2026-02-10T00:00:00Z');
    g(d, ['checkout', '-q', 'main']);
    writeFileSync(join(d, 'api/shared/types/Email.yaml'), 'type: string\nformat: email\nmaxLength: 200\n');
    g(d, ['commit', '-q', '-am', 'main'], '2026-02-05T00:00:00Z');
    g(d, ['merge', '-q', '--no-ff', '-m', 'merge', 'feature'], '2026-06-01T00:00:00Z');
    const r = await run(d);
    expect(r.asOf).toEqual({ date: '2026-02-10T00:00:00.000Z', source: 'head-parents' });
  });

  it('TC-E15-04 backdated commit with --target: target date used, expired exception fails', async () => {
    const f = files();
    f['apispectree.yaml'] = serializeValue({ format: 1, name: 'orders-api', dialect: '3.1', layout: { root: 'api' }, sharing: { exceptions: [{ name: 'LegacyAddress', reason: 'migration', expires: '2025-12-31' }] } }, 'Opaque');
    f[A('shared/schemas/LegacyAddress.yaml')] = serializeValue({ type: 'object', properties: { line: { type: 'string' } } }, 'Schema');
    const d = repo(f, '2026-05-01T00:00:00Z');
    g(d, ['branch', 'target']);
    writeFileSync(join(d, 'api/shared/types/Uuid.yaml'), 'type: string\nformat: uuid\nmaxLength: 36\n');
    g(d, ['commit', '-q', '-am', 'backdated'], '2020-01-01T00:00:00Z');
    const plain = await run(d);
    expect(plain.asOf?.source).toBe('head');
    expect(plain.findings.filter((x) => x.rule === 'IS-004' && x.level === 'E')).toEqual([]);
    const withTarget = await run(d, { target: 'target' });
    expect(withTarget.asOf).toEqual({ date: '2026-05-01T00:00:00.000Z', source: 'target' });
    expect(withTarget.findings.filter((x) => x.rule === 'IS-004' && x.level === 'E').length).toBe(1);
    expect(withTarget.exitCode).toBe(1);
  });

  it('TC-E15-05 outside a git work tree: clock; --staged exits 2', async () => {
    const d = tmp();
    writeFiles(d, files());
    const r = await run(d);
    expect(r.asOf?.source).toBe('clock');
    await expect(run(d, { staged: true })).rejects.toThrow(UsageError);
    const cli = await runCli(['check', d, '--staged', '--engine', 'none', '--report', 'json']);
    expect(cli.code).toBe(2);
    expect(JSON.parse(cli.stdout).exitReason).toBe('config');
    expect(cli.stderr).toMatch(/--staged needs a git work tree/);
  });

  const broken = (text: string) => text.replace(/(summary: .*\n)/, '$1summary: duplicate key\n');

  it('TC-E15-06 partial staging: working file has an error, staged version is clean → --staged passes', async () => {
    const d = repo();
    const p = 'api/operations/v1GetOrder/operation.yaml';
    const clean = readFileSync(join(d, p), 'utf8').replace('summary: Get an order', 'summary: Get one order');
    writeFileSync(join(d, p), clean);
    g(d, ['add', p]);
    writeFileSync(join(d, p), broken(clean));
    const staged = await run(d, { staged: true });
    expect(staged.exitCode).toBe(0);
    const work = await run(d);
    expect(work.findings.map((x) => x.rule)).toContain('IN-002');
  });

  it('TC-E15-07 staged version has an error, working file clean → --staged fails', async () => {
    const d = repo();
    const p = 'api/operations/v1GetOrder/operation.yaml';
    const orig = readFileSync(join(d, p), 'utf8');
    writeFileSync(join(d, p), broken(orig));
    g(d, ['add', p]);
    writeFileSync(join(d, p), orig);
    const staged = await run(d, { staged: true });
    expect(staged.exitCode).toBe(1);
    expect(staged.findings.map((x) => x.rule)).toContain('IN-002');
    expect((await run(d)).exitCode).toBe(0);
  });

  it('TC-E15-08 unmerged index: --staged exits 2 pointing to apicli merge', async () => {
    const d = repo();
    const p = 'api/shared/types/Uuid.yaml';
    g(d, ['checkout', '-q', '-b', 'other']);
    writeFileSync(join(d, p), 'type: string\nformat: uuid\nmaxLength: 1\n');
    g(d, ['commit', '-q', '-am', 'other'], '2026-03-02T00:00:00Z');
    g(d, ['checkout', '-q', 'main']);
    writeFileSync(join(d, p), 'type: string\nformat: uuid\nmaxLength: 2\n');
    g(d, ['commit', '-q', '-am', 'main'], '2026-03-03T00:00:00Z');
    try { g(d, ['merge', '-q', 'other'], '2026-03-04T00:00:00Z'); } catch { /* conflict expected */ }
    await expect(run(d, { staged: true })).rejects.toThrow(/unmerged entries.*apicli merge/);
    const cli = await runCli(['check', d, '--staged', '--engine', 'none', '--report', 'json']);
    expect(cli.code).toBe(2);
    expect(cli.stderr).toMatch(/apicli merge/);
  });

  it('TC-E15-09 --changed-since with a deleted shared file reports RF-002 in the referring files', async () => {
    const d = repo();
    rmSync(join(d, 'api/shared/types/Email.yaml'));
    const r = await run(d, { changedSince: 'HEAD' });
    const rf = r.findings.filter((x) => x.rule === 'RF-002').map((x) => x.location.file).sort();
    expect(rf).toEqual([A('operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml'), A('operations/v1GetOrder/schemas/V1GetOrderCustomer.yaml'), A('operations/v1ListOrders/schemas/V1ListOrdersCustomer.yaml')]);
    expect(r.exitCode).toBe(1);
  });

  it('TC-E15-10 a finding in an unchanged file that references a changed file is reported', async () => {
    const f = files();
    const req = A('operations/v1CreateOrder/schemas/V1CreateOrderRequest.yaml');
    f[req] = f[req]!.replace('  note:\n', '  contact:\n    $ref: ../../../shared/types/Email.yaml\n    maxLength: 10\n  note:\n');
    const bank = A('operations/v1CreateOrder/schemas/V1CreateOrderPaymentBank.yaml');
    f[bank] = f[bank]!.replace('  iban:\n    type: string\n', '  iban:\n    type: string\n    enum: [x]\n    default: y\n');
    const d = repo(f);
    writeFileSync(join(d, 'api/shared/types/Email.yaml'), 'type: string\nformat: email\nmaxLength: 250\n');
    const r = await run(d, { changedSince: 'HEAD' });
    expect(r.findings.map((x) => [x.rule, x.location.file])).toContainEqual(['SC-012', req]);
    // control: a finding in a file that does not reach the change is not reported
    expect(r.findings.map((x) => x.rule)).not.toContain('SC-013');
    const all = await run(d);
    expect(all.findings.map((x) => x.rule)).toContain('SC-013');
  });

  it('TC-E15-11 check, check again, modify one file, check --no-cache: byte-identical reports', async () => {
    const d = repo();
    const o = { asOf: '2026-06-01', engine: PRIMARY_ENGINE };
    const t0 = performance.now(); const cold = await checkCommand(d, o, ['check']); const coldMs = performance.now() - t0;
    const t1 = performance.now(); const warm = await checkCommand(d, o, ['check']); const warmMs = performance.now() - t1;
    expect(renderJson(warm)).toBe(renderJson(cold));
    const segs = readdirSync(join(d, '.apispectree/cache/v1', readdirSync(join(d, '.apispectree/cache/v1'))[0]!));
    expect(segs.length).toBe(1); // the warm run added nothing
    const p = 'api/operations/v1CreateOrder/schemas/V1CreateOrderPaymentBank.yaml';
    writeFileSync(join(d, p), readFileSync(join(d, p), 'utf8').replace('  iban:\n    type: string\n', '  iban:\n    type: string\n    enum: [x]\n    default: y\n'));
    const cached = await checkCommand(d, o, ['check']);
    const uncached = await checkCommand(d, { ...o, cache: false }, ['check']);
    expect(cached.findings.map((x) => x.rule)).toContain('SC-013');
    expect(renderJson(cached)).toBe(renderJson(uncached));
    measure('E-15', 'sampleTreeCheckMs', { cold: Math.round(coldMs), warm: Math.round(warmMs) });
  });

  it('TC-E15-12 kill during cache write: the next run ignores the partial segment; results correct', async () => {
    const d = repo();
    const k = await runCli(['check', d, '--as-of', '2026-06-01', '--engine', 'none', '--report', 'json'], { killAt: 'cache-write' });
    expect(k.paused).toBe('cache-write');
    expect(k.signal).toBe('SIGKILL');
    const base = join(d, '.apispectree/cache/v1');
    const segDir = join(base, readdirSync(base)[0]!);
    const left = readdirSync(segDir);
    expect(left.some((x) => x.endsWith('.tmp'))).toBe(true);
    expect(left.some((x) => x.endsWith('.ndjson'))).toBe(false);
    // a torn temporary segment is never loaded
    const again = await runCli(['check', d, '--as-of', '2026-06-01', '--engine', 'none', '--report', 'json']);
    const fresh = await runCli(['check', d, '--as-of', '2026-06-01', '--engine', 'none', '--report', 'json', '--no-cache']);
    const body = (s: string) => { const j = JSON.parse(s) as Report; return JSON.stringify({ ...j, arguments: [] }); };
    expect(again.code).toBe(0);
    expect(body(again.stdout)).toBe(body(fresh.stdout));
    // a torn line inside a committed segment is skipped too
    const seg = readdirSync(segDir).find((x) => x.endsWith('.ndjson'))!;
    writeFileSync(join(segDir, seg), readFileSync(join(segDir, seg), 'utf8') + '{"k":"torn');
    const third = await runCli(['check', d, '--as-of', '2026-06-01', '--engine', 'none', '--report', 'json']);
    expect(body(third.stdout)).toBe(body(fresh.stdout));
  });

  it('TC-E15-00 measurements: cold/warm check on a 500-operation tree; --staged one-folder change', async () => {
    const { generateTree } = (await import(join(REPO_ROOT, 'test/harness/treeGen.ts'))) as { generateTree: (o: { operations: number; schemaFiles: number; seed: number }) => Map<string, string> };
    const gen = Object.fromEntries(generateTree({ operations: 500, schemaFiles: 2000, seed: 15 }));
    const d = repo(gen);
    const o = { asOf: '2026-06-01', engine: PRIMARY_ENGINE };
    const t0 = performance.now(); const cold = await checkCommand(d, o, ['check']); const coldMs = performance.now() - t0;
    const t1 = performance.now(); const warm = await checkCommand(d, o, ['check']); const warmMs = performance.now() - t1;
    expect(renderJson(warm)).toBe(renderJson(cold));
    const ts = performance.now(); await checkCommand(d, { ...o, engine: 'spectral', cache: false }, ['check']); const spectralColdMs = performance.now() - ts;
    const opFile = Object.keys(gen).find((p) => p.endsWith('/operation.yaml'))!;
    writeFileSync(join(d, opFile), readFileSync(join(d, opFile), 'utf8').replace(/summary: .*/, 'summary: changed summary'));
    g(d, ['add', opFile]);
    const t2 = performance.now(); const staged = await checkCommand(d, { ...o, staged: true }, ['check']); const stagedMs = performance.now() - t2;
    const t3 = performance.now(); const stagedNoEngine = await checkCommand(d, { ...o, staged: true, engine: 'none' }, ['check']); const stagedNoEngineMs = performance.now() - t3;
    measure('E-15', 'tree500', { engine: PRIMARY_ENGINE, spectralColdCheckMs: Math.round(spectralColdMs), files: Object.keys(gen).length, coldCheckMs: Math.round(coldMs), warmCheckMs: Math.round(warmMs), stagedOneFolderMs: Math.round(stagedMs), stagedOneFolderNoEngineMs: Math.round(stagedNoEngineMs), findings: cold.counts.total, stagedExit: staged.exitCode, stagedNoEngineExit: stagedNoEngine.exitCode });
    note('E-15', `500-operation tree: cold check ${Math.round(coldMs)} ms, warm ${Math.round(warmMs)} ms (cache: parse is not cached, the tree is always loaded and the graph always built; file- and closure-scoped rules and the engine run are cached).`);
    const r = await runCheck(await loadTree(new MemoryStore(gen)), { engine: 'none' });
    const errs = r.findings.filter((x) => x.level === 'E');
    // the generator's callback operations carry no operationId (HLD §2.1 requires one): OA-002 is the only error
    expect([...new Set(errs.map((x) => `${x.rule}:${x.message.template}`))]).toEqual(errs.length ? ['OA-002:operation-id-missing'] : []);
    if (errs.length) note('E-15', `test/harness/treeGen.ts (Track D) writes callback operations without operationId: ${errs.length} OA-002 findings on the 500-operation tree (HLD §2.1 requires one per callback operation).`);
  });
});

export type { Report };
