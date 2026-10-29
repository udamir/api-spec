import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { writeFileSync, chmodSync } from 'node:fs';
import type { Finding } from '../../src/report/types.ts';
import {
  migrateCheck, migrateValidate, applyPending, verify, verifyHashes, MI_RULES, buildPreview, writePreview, editedPreviewFiles, readChangelog, lastSeq,
  rebaseMigration, resolveConflict, type Workspace, MemWorkspace,
} from '../../src/migrate/index.ts';
import { ruleBranchPaths, rulePendingAge, ruleCount } from '../../src/migrate/rules.ts';
import { DEFAULT_CONFIG, type MigrateConfig } from '../../src/migrate/types.ts';
import { measure, note, tempDir, rmDir } from '../lib.ts';
import { entityWs, mig, putPending, pendingOnHead } from '../E-63/fixture.ts';

const E = 'E-67';
type C = [string, string, Record<string, unknown>];
const fast = { check: false, breaking: false, examples: false };

async function check(changes: C[], opts: { branch?: string; rules?: { check?: boolean; breaking?: boolean; examples?: boolean }; ticket?: string; cfg?: Partial<MigrateConfig>; ws?: Workspace } = {}): Promise<Finding[]> {
  const ws = opts.ws ?? await entityWs();
  pendingOnHead(ws, opts.ticket ?? 'LB-1', 'fixture', changes);
  return (await migrateCheck(ws, { rules: opts.rules ?? fast, ...(opts.branch ? { branch: opts.branch } : {}), cfg: { ...DEFAULT_CONFIG, ...(opts.cfg ?? {}) } })).findings;
}
const rules = (fs: Finding[]) => fs.map((f) => f.rule);
const at = (fs: Finding[], rule: string) => fs.filter((f) => f.rule === rule).map((f) => f.identityPath);
const DOC: C = ['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: 'Display name' }];
const covered = new Set<string>();
const cover = (r: string) => covered.add(r);

describe('E-67 MI rule catalogue', () => {
  it('TC-E67-01 MI-001 invalid migration file: positive, negative, boundary', async () => {
    const ws = await entityWs();
    ws.writeAll(new Map([['migrations/pending/LB-1-x.yaml', 'migration: LB-1-x\nticket: LB-1\ntitle: x\nbase: "000001"\nextra: 1\nchanges:\n  - id: c1\n    renameColumn: {a: 1}\n  - id: c2\n    setFieldDoc: {entity: Lp, field: name, description: d}\n    addField: {entity: Lp, field: x, schema: {}}\n  - id: c2\n    setFieldDoc: 7\n']]));
    const f = (await migrateCheck(ws, { rules: fast })).findings;
    const msgs = f.filter((x) => x.rule === 'MI-001').map((x) => (x.actual as { problem: string }).problem);
    expect(msgs).toEqual(expect.arrayContaining(['unknown key extra', 'unknown operation renameColumn', 'a change has exactly one operation (found setFieldDoc, addField)', 'operation arguments must be a mapping', 'duplicate change id c2']));
    expect(rules(await check([['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: 'd', color: 'red' }]]))).toContain('MI-001');
    expect(rules(await check([DOC]))).not.toContain('MI-001');
    cover('MI-001');
  });

  it('TC-E67-02 MI-002 ticket missing, malformed or not the branch ticket', async () => {
    expect(at(await check([DOC], { ticket: 'lb-1' }), 'MI-002').length).toBe(1);
    expect(at(await check([DOC], { ticket: 'LB-1', branch: 'feature/LB-2-other' }), 'MI-002').length).toBe(1);
    expect(at(await check([DOC], { ticket: 'LB-1', branch: 'feature/LB-1-symbol-description' }), 'MI-002')).toEqual([]);
    // boundary: a branch name without a ticket
    expect(at(await check([DOC], { ticket: 'LB-1', branch: 'feature/no-ticket' }), 'MI-002').length).toBe(1);
    cover('MI-002');
  });

  it('TC-E67-03 MI-003 preconditions against the base', async () => {
    expect(at(await check([['c1', 'removeField', { entity: 'Lp', field: 'nope' }]]), 'MI-003')).toEqual(['c1']);
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-1', 'x', []);
    const withExpect = async (value: unknown) => {
      const w = await entityWs();
      putPending(w, { ...mig('LB-1', 'x', [], lastSeq(w)), changes: [{ id: 'c1', op: 'setFieldDoc', args: { entity: 'Lp', field: 'name', description: 'd' }, expect: [{ file: 'model/Lp/Lp.yaml', path: 'properties/name/maxLength', value }] }] });
      return (await migrateCheck(w, { rules: fast })).findings;
    };
    expect(at(await withExpect(32), 'MI-003')).toEqual(['c1']);
    expect(at(await withExpect(64), 'MI-003')).toEqual([]); // boundary: expect equal to the base value
    cover('MI-003');
  });

  it('TC-E67-04 MI-004 alignment: strict, overlap, and a base naming a pending migration (X4)', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-9', 'main change', [['c1', 'setFieldDoc', { entity: 'Schedule', field: 'name', description: 'x' }]]);
    await applyPending(ws, { check: false });
    putPending(ws, mig('LB-1', 'branch', [DOC], '000001'));
    expect(at((await migrateValidate(ws, { rules: fast })).findings, 'MI-004').length).toBe(1);
    // overlap: main touched Schedule, the branch touches Lp → ready
    expect(at((await migrateValidate(ws, { rules: fast, cfg: { ...DEFAULT_CONFIG, alignment: 'overlap' } })).findings, 'MI-004')).toEqual([]);
    // overlap with the same file → not ready
    const ws2 = await entityWs();
    pendingOnHead(ws2, 'LB-9', 'main change', [['c1', 'setFieldDoc', { entity: 'Lp', field: 'enabled', description: 'x' }]]);
    await applyPending(ws2, { check: false });
    putPending(ws2, mig('LB-1', 'branch', [DOC], '000001'));
    expect(at((await migrateValidate(ws2, { rules: fast, cfg: { ...DEFAULT_CONFIG, alignment: 'overlap' } })).findings, 'MI-004').length).toBe(1);
    // aligned after rebase
    await rebaseMigration(ws, {});
    expect(at((await migrateValidate(ws, { rules: fast })).findings, 'MI-004')).toEqual([]);
    // X4: main has a pending migration; a branch whose base names it is aligned
    const ws3 = await entityWs();
    putPending(ws3, mig('LB-1', 'branch', [DOC], 'LB-9-main-change'));
    const v = await migrateValidate(ws3, { rules: fast, mainPending: ['LB-9-main-change'] });
    expect(at(v.findings, 'MI-004')).toEqual([]);
    cover('MI-004');
  });

  it('TC-E67-05 MI-005 rule findings on the result, each mapped to the change that produced the element', async () => {
    const f = await check([DOC, ['c2', 'jsonPatch', { file: 'paths/v1/lps/getApiV1Lps.yaml', ops: [{ op: 'remove', path: '/x-aspec-route' }] }]], { rules: { check: true, breaking: false, examples: false } });
    expect(at(f, 'MI-005').length).toBeGreaterThan(0);
    expect(new Set(at(f, 'MI-005'))).toEqual(new Set(['c2']));
    expect(at(await check([DOC], { rules: { check: true, breaking: false, examples: false } }), 'MI-005')).toEqual([]);
    cover('MI-005');
  });

  it('TC-E67-06 MI-006 breaking change to a baseline endpoint without versionEndpoint; versioned endpoint must resolve as before', async () => {
    const tighten: C = ['c1', 'tightenInView', { view: 'CoreSymbol/create', field: 'name', set: { maxLength: 10 } }];
    const f = await check([tighten], { rules: { check: false, breaking: true, examples: false } });
    expect(f.filter((x) => x.rule === 'MI-006').map((x) => (x.actual as { endpoint: string }).endpoint)).toEqual(['POST /api/v1/core/symbols']);
    expect(f.find((x) => x.rule === 'MI-006')!.remediation.command).toBe('aspec migrate version-endpoint "POST /api/v1/core/symbols"');
    expect(at(f, 'MI-006')).toEqual(['c1']);
    // negative: the same tightening on a new v2 view only
    const ok = await check([
      ['c1', 'versionEndpoint', { endpoint: 'POST /api/v1/core/symbols' }],
      ['c2', 'createView', { view: 'CoreSymbol/v2/create', schema: { allOf: [{ $entity: 'CoreSymbol' }, { required: ['name'], properties: { name: { maxLength: 10 } } }] } }],
      ['c3', 'changeEndpoint', { endpoint: 'POST /api/v2/core/symbols', ops: [{ setRequestBody: { required: true, content: { 'application/json': { schema: { $view: 'CoreSymbol/v2/create' } } } } }] }],
    ], { rules: { check: false, breaking: true, examples: false } });
    expect(at(ok, 'MI-006')).toEqual([]);
    // boundary: removing an endpoint: refused without successor (op precondition), MI-006 when forced, allowed after deprecation with a successor
    expect(at(await check([['c1', 'removeEndpoint', { endpoint: 'GET /api/v1/schedules' }]], { rules: { check: false, breaking: true, examples: false } }), 'MI-003')).toEqual(['c1']);
    expect(at(await check([['c1', 'removeEndpoint', { endpoint: 'GET /api/v1/schedules', force: true }]], { rules: { check: false, breaking: true, examples: false } }), 'MI-006')).toEqual(['c1']);
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-5', 'v2', [['c1', 'versionEndpoint', { endpoint: 'GET /api/v1/schedules' }]]);
    await applyPending(ws, { check: false });
    expect(at(await check([['c1', 'removeEndpoint', { endpoint: 'GET /api/v1/schedules' }]], { ws, rules: { check: false, breaking: true, examples: false } }), 'MI-006')).toEqual([]);
    cover('MI-006');
  });

  it('TC-E67-07 MI-007 examples: invalid after the change, a new field without a record, a relation ID without a record', async () => {
    const ex = { check: false, breaking: false, examples: true };
    expect(at(await check([['c1', 'tightenField', { entity: 'CoreSymbol', field: 'priceDigits', set: { maximum: 3 } }]], { rules: ex }), 'MI-007')).toEqual(['c1']);
    expect(at(await check([['c1', 'tightenField', { entity: 'CoreSymbol', field: 'priceDigits', set: { maximum: 5 } }]], { rules: ex }), 'MI-007')).toEqual([]); // boundary: eurusd has 5
    expect(at(await check([['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string' } }]], { rules: ex }), 'MI-007')).toEqual(['c1']);
    expect(at(await check([['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string' } }], ['c2', 'setExample', { entity: 'CoreSymbol', record: 'eurusd', path: '/description', value: 'Euro' }]], { rules: ex }), 'MI-007')).toEqual([]);
    expect(at(await check([['c1', 'setExample', { entity: 'CoreSymbol', record: 'eurusd', path: '/scheduleId', value: 99 }]], { rules: ex }), 'MI-007')).toEqual(['c1']);
    cover('MI-007');
  });

  it('TC-E67-08 MI-008 an applied migration modified or removed', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-1', 'x', [DOC]);
    await applyPending(ws, { check: false });
    expect(verifyHashes(ws)).toEqual([]);
    const a = ws.clone();
    const p = a.list('migrations/applied').find((x) => x.includes('000002'))!;
    a.files.set(p, a.read(p)! + '# comment\n');
    expect(rules(verifyHashes(a))).toEqual(['MI-008']);
    const b = ws.clone();
    b.files.delete(p);
    expect(rules(verifyHashes(b))).toEqual(['MI-008']);
    cover('MI-008');
  });

  it('TC-E67-09 MI-009 catches every direct edit of materialized files, the changelog and applied migrations', async () => {
    const paths = ['api/openapi.yaml', 'api/model/CoreSymbol/CoreSymbol.yaml', 'api/model/CoreSymbol/views/read.yaml', 'api/model/CoreSymbol/examples.yaml', 'api/paths/v1/lps/getApiV1Lps.yaml',
      'api/paths/v1/core/symbols/_schemas/CoreSymbolList.yaml', 'api/shared/errors/CpError.yaml', 'api/shared/enums/SymbolGroupKind.yaml', 'api/exports/X.yaml', 'migrations/changelog.yaml', 'migrations/applied/000001-baseline.yaml', 'migrations/archive/000001-baseline.yaml'];
    expect(ruleBranchPaths(paths, { treeRoot: 'api' }).length).toBe(paths.length);
    expect(ruleBranchPaths(['migrations/pending/LB-1-x.yaml', 'README.md'], { treeRoot: 'api' })).toEqual([]);
    // tree at the repository root (layout.root: .)
    expect(ruleBranchPaths(['openapi.yaml', 'model/A/A.yaml', 'shared/enums/E.yaml'], { treeRoot: '' }).length).toBe(3);
    // X5: on main, an MR that edits or deletes a pending migration of another MR
    expect(ruleBranchPaths(['migrations/pending/LB-2-other.yaml'], { treeRoot: 'api', onMain: true, ownPending: ['migrations/pending/LB-1-x.yaml'] }).length).toBe(1);
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-1', 'x', [DOC]);
    const f = await migrateCheck(ws, { rules: fast, changedPaths: ['migrations/pending/LB-1-fixture.yaml', 'api/model/Lp/Lp.yaml'] });
    expect(f.findings.filter((x) => x.rule === 'MI-009').map((x) => x.location.file)).toEqual(['api/model/Lp/Lp.yaml']);
    measure(E, 'mi009_paths_flagged', paths.length);
    cover('MI-009');
  });

  it('TC-E67-10 MI-010 pending count, duplicate IDs, names already applied', async () => {
    const cfg = DEFAULT_CONFIG;
    expect(rules(ruleCount(['a', 'b'], ['A', 'B'], new Set(), cfg))).toEqual(['MI-010']);
    expect(rules(ruleCount(['a'], ['A'], new Set(['A']), cfg))).toEqual(['MI-010']);
    expect(rules(ruleCount(['a'], ['A'], new Set(), cfg, ['A']))).toEqual(['MI-010']);
    expect(ruleCount(['a'], ['A'], new Set(), cfg)).toEqual([]);
    expect(ruleCount(['a', 'b'], ['A', 'B'], new Set(), { ...cfg, perBranch: 2 })).toEqual([]);
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-1', 'one', [DOC]);
    pendingOnHead(ws, 'LB-1', 'two', [DOC]);
    expect(rules((await migrateCheck(ws, { rules: fast })).findings)).toContain('MI-010');
    cover('MI-010');
  });

  it('TC-E67-11 MI-011 drift on main', async () => {
    const ws = await entityWs();
    expect((await verify(ws, { mode: 'last' })).ok).toBe(true);
    const d = ws.clone();
    d.files.set('api/model/Lp/Lp.yaml', d.read('api/model/Lp/Lp.yaml')!.replace('title: Liquidity provider', 'title: LP'));
    expect(rules((await verify(d, { mode: 'last' })).findings)).toEqual(['MI-011']);
    cover('MI-011');
  });

  it('TC-E67-12 MI-012 low-level change where a semantic operation exists, and lowLevel: review', async () => {
    const jp: C = ['c1', 'jsonPatch', { file: 'model/Lp/Lp.yaml', ops: [{ op: 'add', path: '/properties/name/description', value: 'x' }] }];
    const f = await check([jp]);
    expect(at(f, 'MI-012')).toEqual(['c1']);
    expect((f.find((x) => x.rule === 'MI-012')!.actual as { semantic: string }).semantic).toBe('setFieldDoc');
    // boundary: an edit the catalogue lacks (an operation extension) is not flagged under allow, flagged under review
    const ext: C = ['c1', 'jsonPatch', { file: 'paths/v1/lps/getApiV1Lps.yaml', ops: [{ op: 'add', path: '/x-internal', value: true }] }];
    expect(at(await check([ext]), 'MI-012')).toEqual([]);
    expect(at(await check([ext], { cfg: { lowLevel: 'review' } }), 'MI-012')).toEqual(['c1']);
    expect(at(await check([DOC], { cfg: { lowLevel: 'review' } }), 'MI-012')).toEqual([]);
    cover('MI-012');
  });

  it('TC-E67-13 MI-014 a change without effect', async () => {
    expect(at(await check([['c1', 'setFieldDoc', { entity: 'CoreSymbol', field: 'name', description: 'Unique per tenant, case-insensitive' }]]), 'MI-014')).toEqual(['c1']);
    expect(at(await check([DOC]), 'MI-014')).toEqual([]);
    cover('MI-014');
  });

  it('TC-E67-14 MI-015 a change without inverse', async () => {
    const rm = (test: boolean): C => ['c1', 'jsonPatch', { file: 'model/Lp/Lp.yaml', ops: [...(test ? [{ op: 'test', path: '/properties/enabled', value: { type: 'boolean' } }] : []), { op: 'remove', path: '/properties/enabled' }] }];
    expect(at(await check([rm(false)]), 'MI-015')).toEqual(['c1']);
    expect(at(await check([rm(true)]), 'MI-015')).toEqual([]);
    expect(at(await check([['c1', 'overlay', { actions: [{ target: '$.components.schemas.Lp.properties.enabled', remove: true }] }]]), 'MI-015')).toEqual(['c1']);
    cover('MI-015');
  });

  it('TC-E67-15 MI-016 a pending migration on main older than the apply timeout', () => {
    const now = 1_000_000_000_000;
    expect(rules(rulePendingAge([{ path: 'migrations/pending/a.yaml', mergedAtMs: now - 31 * 60_000 }], now, DEFAULT_CONFIG))).toEqual(['MI-016']);
    expect(rulePendingAge([{ path: 'a', mergedAtMs: now - 5 * 60_000 }], now, DEFAULT_CONFIG)).toEqual([]);
    expect(rulePendingAge([{ path: 'a', mergedAtMs: now - 30 * 60_000 }], now, DEFAULT_CONFIG)).toEqual([]); // boundary: exactly the timeout
    expect(rules(rulePendingAge([{ path: 'a', mergedAtMs: now - 11 * 60_000 }], now, { ...DEFAULT_CONFIG, applyTimeoutMinutes: 10 }))).toEqual(['MI-016']);
    cover('MI-016');
  });

  it('TC-E67-16 MI-017 remove plus add with the same content', async () => {
    const f = await check([['c1', 'removeField', { entity: 'LpSymbol', field: 'markup', force: true }], ['c2', 'addField', { entity: 'LpSymbol', field: 'margin', schema: { type: 'number', minimum: 0 } }]]);
    expect(at(f, 'MI-017')).toEqual(['c2']);
    expect((f.find((x) => x.rule === 'MI-017')!.expected)).toBe('renameField');
    expect(at(await check([['c1', 'removeField', { entity: 'LpSymbol', field: 'markup', force: true }], ['c2', 'addField', { entity: 'LpSymbol', field: 'margin', schema: { type: 'number', minimum: 1 } }]]), 'MI-017')).toEqual([]);
    cover('MI-017');
  });

  it('TC-E67-17 MI-018 preview files edited by hand', async () => {
    const dir = tempDir('aspec-e67-');
    try {
      const ws = await entityWs();
      pendingOnHead(ws, 'LB-1', 'x', [DOC]);
      const pv = await buildPreview(ws, { classify: false });
      const out = join(dir, 'preview');
      expect(writePreview(dir, pv, { out, manifest: ws.read('aspec.yaml')! }).findings).toEqual([]);
      expect(editedPreviewFiles(out)).toEqual([]);
      const f = join(out, 'api/model/Lp/Lp.yaml');
      chmodSync(f, 0o644);
      writeFileSync(f, 'title: edited\n');
      expect(editedPreviewFiles(out)).toEqual(['api/model/Lp/Lp.yaml']);
      const again = writePreview(dir, pv, { out, manifest: ws.read('aspec.yaml')! });
      expect(rules(again.findings)).toEqual(['MI-018']);
      expect(editedPreviewFiles(out)).toEqual([]);
    } finally { rmDir(dir); }
    cover('MI-018');
  });

  it('TC-E67-18 MI-019 a conflicted operation remains', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-9', 'main', [['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: 'A' }]]);
    await applyPending(ws, { check: false });
    putPending(ws, mig('LB-1', 'branch', [['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: 'B' }]], '000001'));
    const r = await rebaseMigration(ws, {});
    expect(at((await migrateCheck(ws, { rules: fast })).findings, 'MI-019')).toEqual(['c1']);
    await resolveConflict(ws, r.conflicts[0]!.id, { take: 'branch' });
    expect(at((await migrateCheck(ws, { rules: fast })).findings, 'MI-019')).toEqual([]);
    cover('MI-019');
  });

  it('TC-E67-19 every MI rule of the design has fixtures; findings carry fixed templates and change IDs', () => {
    const all = Object.keys(MI_RULES);
    expect(all.filter((r) => !covered.has(r))).toEqual([]);
    expect(all).not.toContain('MI-013');
    measure(E, 'mi_rules', all.length);
    note(E, 'The design numbers MI rules MI-001 to MI-019 without MI-013; the catalogue keeps the gap. MI-016 needs the merge time of a pending migration, which only CI (or git log) knows; it is a pure function of (merge time, now, timeout) here.');
    void readChangelog; void MemWorkspace;
  });
});
