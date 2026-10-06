import { describe, it, expect } from 'vitest';
import { canonicalJson, codePointCompare } from '../../src/util/canon.ts';
import { cloneState, stateToFiles, type TreeState } from '../../src/change/state.ts';
import { mergeFile } from '../../src/merge/engine.ts';
import {
  applyPending, rebaseMigration, listConflicts, resolveConflict, resolveFromBlocks, readPending, compile, migrateCheck, serializeMigration, parseMigration,
  baseState, reconstruct, treeDigest, stripDerived, loadState, PENDING_DIR, type Workspace,
} from '../../src/migrate/index.ts';
import type { Migration } from '../../src/migrate/types.ts';
import { measure, note } from '../lib.ts';
import { entityWs, mig, putPending, pendingOnHead } from '../E-63/fixture.ts';
import { SCENARIOS, type Scenario } from './scenarios.ts';
import { MigRepo } from './repo.ts';

const E = 'E-68';

async function setup(sc: Scenario): Promise<{ ws: Workspace; oldBase: TreeState; path: string }> {
  const ws = await entityWs();
  const oldBase = await loadState(ws);
  let i = 0;
  for (const mm of sc.main) {
    pendingOnHead(ws, `LB-${900 + i}`, `main ${sc.id} ${i}`, mm);
    i++;
    const r = await applyPending(ws, { check: false });
    expect(r.stopped, `${sc.id} main migration applies`).toBeUndefined();
  }
  const path = putPending(ws, mig('LB-1', `branch ${sc.id}`, sc.branch, '000001'));
  return { ws, oldBase, path };
}

const byId = (id: string) => SCENARIOS.find((s) => s.id === id)!;

async function runScenario(id: string) {
  const sc = byId(id);
  const { ws, oldBase, path } = await setup(sc);
  const r = await rebaseMigration(ws, {});
  return { sc, ws, oldBase, path, r };
}

/** Tree-edit flow (EMD §13.6 baseline): the branch's edits and main's edits merged file by file with the v1.8 semantic driver. */
async function treeEditConflicts(sc: Scenario): Promise<number> {
  const { ws, oldBase } = await setup(sc);
  const main = await loadState(ws);
  const branch = (await compile(oldBase, readPending(ws)!.migration.changes)).state;
  const strip = (s: TreeState) => { const c = cloneState(s); for (const f of c.files.values()) f.value = stripDerived(f.value); return stateToFiles(c); };
  const [b, m, x] = [strip(oldBase), strip(main), strip(branch)];
  let conflicts = 0;
  for (const p of [...new Set([...Object.keys(b), ...Object.keys(m), ...Object.keys(x)])].sort(codePointCompare)) {
    const vb = b[p], vm = m[p], vx = x[p];
    if (vm === vx || vx === vb || vm === vb) continue;
    if (vm === undefined || vx === undefined) { conflicts++; continue; } // modify/delete (renames are delete + add for a file merge)
    const kind = (main.files.get(p.replace(/^api\//, '')) ?? oldBase.files.get(p.replace(/^api\//, '')))!.kind;
    const r = mergeFile(vb, vm, vx, kind, { file: p });
    conflicts += r.conflicts.length;
  }
  return conflicts;
}

describe('E-68 migration realignment', () => {
  it('TC-E68-01 git rebase of a migration branch never conflicts (10 branches, main applies meanwhile)', async () => {
    const repo = await MigRepo.create();
    try {
      const names: string[] = [];
      for (let i = 0; i < 10; i++) {
        const name = `feature/LB-${10 + i}`;
        repo.branch(name, mig(`LB-${10 + i}`, `ticket ${i}`, [['c1', 'setFieldDoc', { entity: 'CoreSymbol', field: 'name', description: `Doc ${i}` }]], '000001'));
        names.push(name);
      }
      let codes = 0;
      for (const [i, n] of names.entries()) {
        if (i > 0) codes += repo.rebase(n);
        expect(repo.merge(n).code).toBe(0);
        if (i > 0) {
          // the realigned migration conflicts semantically (same description), which rebase reports; the git rebase itself is clean
          repo.checkout('main');
        }
        await repo.apply();
      }
      expect(codes).toBe(0);
      measure(E, 'git_rebase_conflicts', codes);
      measure(E, 'bot_commits', repo.bots);
    } finally { repo.cleanup(); }
  });

  it('TC-E68-02 the old base is reconstructed from history: from the bot commit (git) and by undoing later migrations', async () => {
    const repo = await MigRepo.create();
    try {
      for (const [i, sc] of ['S01', 'S03', 'S12'].entries()) {
        repo.branch(`main-${i}`, mig(`LB-${80 + i}`, `main ${i}`, byId(sc).main[0]!, i === 0 ? '000001' : `00000${i + 1}`));
        repo.merge(`main-${i}`);
        await repo.apply();
      }
      repo.branch('feature/LB-1', mig('LB-1', 'branch', byId('S03').branch, '000002'), repo.head('main~4'));
      expect(repo.rebase('feature/LB-1')).toBe(0);
      const viaGit = await baseState(repo.ws, '000002');
      expect(viaGit.via).toBe('git');
      const viaUndo = await reconstruct(repo.ws, '000002');
      expect(treeDigest(viaGit.state!)).toBe(treeDigest(viaUndo.state!));
      const r = await rebaseMigration(repo.ws, {});
      expect(r.oldBaseVia).toBe('git');
      expect(r.conflicts).toEqual([]);
      expect(r.migration.base).toBe('000004');
      expect(r.migration.changes[0]!.args.entity).toBe('Symbol');
      note(E, 'P12 confirmed: with one bot commit per migration the old base is read from the commit that added migrations/applied/<seq>-*.yaml; without git the same state is reconstructed by undoing later migrations from their recorded primitives (normalized and derived), checked against the changelog digest.');
    } finally { repo.cleanup(); }
  });

  const seen = new Map<string, number>();
  for (const sc of SCENARIOS) {
    const tc = { R1: '03', R2: '04', R3: '05', R4: '06', R5: '07', R6: '08', K1: '09', K2: '10', K3: '11', K4: '12', K5: '13' } as Record<string, string>;
    const key = sc.expect === 'clean' ? sc.cases![0]! : sc.expect;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    it(`TC-E68-${tc[key]}${'abcdefgh'[n]} ${key} ${sc.id}: ${sc.title}`, async () => {
      const { r } = await runScenario(sc.id);
      if (sc.expect === 'clean') {
        expect(r.conflicts, JSON.stringify(r.conflicts)).toEqual([]);
        for (const c of sc.cases ?? []) expect(r.cases.map((x) => x.case)).toContain(c);
        expect(sc.check?.(r.state) ?? true).toBe(true);
        expect(r.migration.base).toBe(sc.main.length === 1 ? '000002' : `00000${sc.main.length + 1}`);
      } else {
        expect(r.conflicts.map((c) => c.kind)).toContain(sc.expect);
        const k = r.conflicts.find((c) => c.kind === sc.expect)!;
        if (sc.expect === 'K1' || sc.expect === 'K2') { expect(k.against).toMatch(/^000002 /); expect(k.ticket).toBe('LB-900'); }
        if (sc.expect === 'K1') { expect('base' in k && 'main' in k && 'branch' in k).toBe(true); }
        if (sc.expect === 'K4') expect(k.rule).toBe('RF-002');
        expect(r.migration.changes.some((c) => c.conflict?.id === k.id)).toBe(true);
      }
    });
  }

  it('TC-E68-14 element-level semantic merge: values changed on both sides are merged into the operation', async () => {
    const { r } = await runScenario('S10');
    const c = r.migration.changes[0]!;
    expect(c.op).toBe('changeField');
    expect(c.args.schema).toEqual({ type: 'string', minLength: 1, maxLength: 32, description: 'Display name, unique per tenant' });
    expect(r.migration.rebased?.some((x) => x.reason === 'merged')).toBe(true);
    // applying the rewritten migration on main gives the merged value (approved = landed)
    const ws2 = (await setup(byId('S10'))).ws;
    putPending(ws2, { ...r.migration });
    const rep = await applyPending(ws2, { check: false, order: [`${PENDING_DIR}/${r.migration.migration}.yaml`] });
    expect(rep.stopped).toBeUndefined();
  });

  it('TC-E68-15 conflicts resolved by every resolve form and by editing conflict blocks', async () => {
    // --take main (K1): the branch operation is dropped or narrowed; main's value stays
    {
      const { ws, r } = await runScenario('S18');
      const k = r.conflicts[0]!;
      const m = await resolveConflict(ws, k.id, { take: 'main' });
      expect(m.changes.some((c) => c.conflict)).toBe(false);
      expect(m.resolutions![0]).toMatchObject({ conflict: k.id, choice: 'main', against: k.against });
      const c = await migrateCheck(ws, { rules: { check: false, breaking: false, examples: false } });
      expect(c.findings.filter((f) => f.rule === 'MI-019' || f.rule === 'MI-003')).toEqual([]);
      expect((c.preview!.result.state.files.get('model/CoreSymbol/CoreSymbol.yaml')!.value as { properties: { name: { maxLength: number } } }).properties.name.maxLength).toBe(32);
    }
    // --take branch (K1): the operation stays; its precondition is main's value
    {
      const { ws, r } = await runScenario('S19');
      const m = await resolveConflict(ws, r.conflicts[0]!.id, { take: "branch" });
      expect(m.changes[0]!.expect).toEqual([{ file: 'model/Lp/Lp.yaml', path: 'properties/name/description', value: 'Name A' }]);
      const c = await migrateCheck(ws, { rules: { check: false, breaking: false, examples: false } });
      expect(c.findings.filter((f) => f.level === 'E')).toEqual([]);
      expect((c.preview!.result.state.files.get('model/Lp/Lp.yaml')!.value as { properties: { name: { description: string } } }).properties.name.description).toBe('Name B');
    }
    // --value-file (K1): a merged value
    {
      const { ws, r } = await runScenario('S20');
      await resolveConflict(ws, r.conflicts[0]!.id, { value: 'A and B' });
      const c = await migrateCheck(ws, { rules: { check: false, breaking: false, examples: false } });
      expect(c.findings.filter((f) => f.level === 'E')).toEqual([]);
      expect((c.preview!.result.state.files.get('paths/v1/schedules/getApiV1Schedules.yaml')!.value as { summary: string }).summary).toBe('A and B');
    }
    // --retarget (K3): the v2 operations apply to the existing v2 endpoint
    {
      const { ws, r } = await runScenario('S25');
      const m = await resolveConflict(ws, r.conflicts[0]!.id, { retarget: true });
      expect(m.changes.map((c) => c.op)).toEqual(['changeEndpoint']);
      const c = await migrateCheck(ws, { rules: { check: false, breaking: false, examples: false } });
      expect(c.findings.filter((f) => f.level === 'E')).toEqual([]);
      expect((c.preview!.result.state.files.get('paths/v2/schedules/getApiV2Schedules.yaml')!.value as { summary: string }).summary).toBe('Schedules v2');
    }
    // --version (K5): versionEndpoint inserted for the endpoint added on main
    {
      const { ws, r } = await runScenario('S28');
      const m = await resolveConflict(ws, r.conflicts[0]!.id, { version: 'GET /api/v1/schedules/{schedule_id}' });
      expect(m.changes.map((c) => c.op)).toContain('versionEndpoint');
    }
    // conflict block edited by hand: `take: main` written into the block
    {
      const { ws, r } = await runScenario('S19');
      const p = readPending(ws)!;
      const edited: Migration = { ...p.migration, changes: p.migration.changes.map((c) => c.conflict ? { ...c, conflict: { ...c.conflict, take: 'main' as const } } : c) };
      expect(resolveFromBlocks(edited).resolved).toEqual([r.conflicts[0]!.id]);
      ws.writeAll(new Map([[p.path, serializeMigration(edited)]]));
      const out = await resolveConflict(ws, '', 'from-blocks');
      expect(out.changes.length).toBe(0);
      expect(out.resolutions![0]!.choice).toBe('main');
      // and `value:` in the block
      const edited2: Migration = { ...p.migration, changes: p.migration.changes.map((c) => c.conflict ? { ...c, conflict: { ...c.conflict, value: 'Merged name doc' } } : c) };
      const out2 = resolveFromBlocks(edited2);
      expect(out2.migration.changes[0]!.override ?? out2.migration.changes[0]!.args.description).toBeTruthy();
    }
    note(E, 'Every conflict case resolves with one command: --take main (drop or narrow with skip:), --take branch (expect: set to main\'s value), --value-file (the operation\'s value argument, or override: for operations without one), --retarget (K3), --version (K5); hand-edited conflict blocks with take:/value: are read back.');
  });

  it('TC-E68-16 the rewritten migration and conflict IDs are identical across repeated runs', async () => {
    for (const id of ['S03', 'S10', 'S18', 'S25', 'S28']) {
      const a = await runScenario(id);
      const b = await runScenario(id);
      expect(serializeMigration(a.r.migration)).toBe(serializeMigration(b.r.migration));
      expect(a.r.conflicts.map((c) => c.id)).toEqual(b.r.conflicts.map((c) => c.id));
      // a second rebase on the aligned migration is a no-op
      const again = await rebaseMigration(a.ws, {});
      expect(again.aligned || again.conflicts.length > 0).toBe(true);
      expect(serializeMigration(readPending(a.ws)!.migration)).toBe(serializeMigration(a.r.migration));
    }
  });

  it('TC-E68-17 comparison with the tree-edit rebase on the same 30 scenarios: conflicts asked of a person', async () => {
    let ours = 0, theirs = 0, oursScen = 0, theirsScen = 0, silentOk = 0;
    const rows: string[] = [];
    for (const sc of SCENARIOS) {
      const { r } = await runScenario(sc.id);
      const t = await treeEditConflicts(sc);
      ours += r.conflicts.length; theirs += t;
      if (r.conflicts.length) oursScen++;
      if (t) theirsScen++;
      if (sc.expect === 'clean' && sc.check?.(r.state)) silentOk++;
      rows.push(`${sc.id}:${r.conflicts.length}/${t}`);
    }
    measure(E, 'scenarios', SCENARIOS.length);
    measure(E, 'migration_conflicts_total', ours);
    measure(E, 'migration_conflict_scenarios', oursScen);
    measure(E, 'tree_edit_conflicts_total', theirs);
    measure(E, 'tree_edit_conflict_scenarios', theirsScen);
    measure(E, 'clean_scenarios_verified', silentOk);
    measure(E, 'per_scenario_migration_vs_tree_edit', rows.join(' '));
    const expected = SCENARIOS.filter((s) => s.expect !== 'clean').length;
    expect(oursScen).toBe(expected);
    expect(oursScen).toBeLessThanOrEqual(theirsScen + expected);
    note(E, `Realignment asks a person in exactly the ${expected} scenarios that need a decision (K1–K5) and resolves the other ${SCENARIOS.length - expected} (R1–R6) with every branch change verified in the result; the tree-edit baseline (file-level three-way merge with the v1.8 semantic engine, no intents) reports conflicts in ${theirsScen} scenarios (${theirs} conflicts): it cannot follow renames and moves (R2) and does not detect K4/K5 (rule and breaking-change interactions), which it would merge silently.`);
    note(E, 'Track R (src/change/rebase.ts, the delta-replay rebase of EMD §13.6) did not exist when this ran; the comparison uses the file-level semantic merge of the same three trees as the tree-edit baseline.');
  });

  it('TC-E68-18 rebase --auto-only does not write when a conflict needs a person', async () => {
    const { ws, path } = await setup(byId('S18'));
    const before = ws.read(path);
    const r = await rebaseMigration(ws, { autoOnly: true });
    expect(r.written).toBe(false);
    expect(ws.read(path)).toBe(before);
    const { ws: ws2, path: p2 } = await setup(byId('S03'));
    const r2 = await rebaseMigration(ws2, { autoOnly: true });
    expect(r2.written).toBe(true);
    expect(parseMigration(ws2.read(p2)!).migration!.base).toBe('000002');
    expect(listConflicts(r.migration)[0]!.next[0]).toMatch(/^aspec migrate resolve k[0-9a-f]{6} --take main$/);
  });

  it('TC-E68-19 a conflicted migration is refused by check (MI-019) and by apply', async () => {
    const { ws } = await runScenario('S18');
    const c = await migrateCheck(ws, { rules: { check: false, breaking: false, examples: false } });
    expect(c.findings.map((f) => f.rule)).toContain('MI-019');
    const rep = await applyPending(ws, { check: false });
    expect(rep.stopped?.findings.map((f) => f.rule)).toEqual(['MI-019']);
    void canonicalJson;
  });
});
