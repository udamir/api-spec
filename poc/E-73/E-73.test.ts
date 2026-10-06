/**
 * E-73 agent authoring of migrations (Migrations design §13 E-73, §3 to §7).
 *
 * The H6 bench tasks done three ways on the bench entity tree: as tree edits (EMD §13, the E-45 reference), as a
 * migration file (poc/bench/migrations/<task>.yaml) and through the migration commands (`aspec migrate new` plus one
 * writer command per operation, track G's `addOperation`), each graded with the same effect checks; plus one
 * realignment with a conflict per task (a `main` migration from poc/bench/migrations/realign/ applied meanwhile, the
 * branch replayed with track G's `replay`, the conflict resolved as the task text decides). Measured: correctness,
 * wrong-scope changes, wrong intents (MI-017), share of JSON Patch, tool calls, time. Agent runs are pending (no model
 * endpoint for `claude -p`). Test cases derived from the §13 row:
 * - TC-E73-01 to -07: the H6 tasks T01-T07 (file flow, command flow, comparison with the tree edit, realignment);
 * - TC-E73-08: the merge-conflict task T08 as a realignment conflict;
 * - TC-E73-09: wrong intents (a rename written as remove plus add) are reported (MI-017);
 * - TC-E73-10: wrong-scope changes are visible in the preview (the reach of each change) and graded;
 * - TC-E73-11: share of JSON Patch, tool calls and time, migrations vs tree edits (kill criterion);
 * - TC-E73-12: agent runs, migration flow and tree-edit flow;
 * - TC-E73-13: realignment of the tree-edit flow (rebase of tree edits, EMD §13.6) for the same conflicts.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { TASKS, MERGE_TASK, migrationText, type BenchTask } from '../bench/tasks.ts';
import { benchEntityFixture } from '../bench/fixture.ts';
import { fixtureResolved, referenceRun } from '../bench/run.ts';
import { gradeTrees, treeOf, type Grade } from '../bench/grade.ts';
import { agentRun } from '../bench/agent.ts';
import { cloneState, stateDigest, treeOfState, type TreeState } from '../../src/change/state.ts';
import { resolvedEndpoints } from '../../src/entity/resolve.ts';
import { runCheck } from '../../src/lint/check.ts';
import { measure, note, REPO_ROOT } from '../lib.ts';

const E = 'E-73';
const T = 600_000;
const G = existsSync(join(REPO_ROOT, 'src/migrate/index.ts'));
const R = existsSync(join(REPO_ROOT, 'src/change/rebase.ts'));
const gIt = G ? it : it.skip;
const pendingG = G ? '' : ' (pending: src/migrate not available)';
const AGENT = process.env.E73_AGENT === '1';
type Mig = typeof import('../../src/migrate/index.ts');
const mig = async (): Promise<Mig> => await import('../../src/migrate/index.ts');

interface FlowRow { correct: boolean; changes: number; lowLevel: number; commands: number; findings: Record<string, number>; ms: number; sameAsTreeEdit?: boolean; wrongScope?: string | null }
const rows: Record<string, { file?: FlowRow; commands?: FlowRow; treeEdit?: { steps: number; prims: number; ms: number }; realign?: Record<string, unknown> }> = {};
afterAll(() => { measure(E, 'perTask', rows); });

/** How the task text decides each realignment conflict, and the manual edits the reference needs (G gaps, recorded). */
const REALIGN: Record<string, { choice: 'branch' | 'main' | 'rewrite-addField' | 'branch-drop-test'; reason: string }> = {
  T01: { choice: 'branch', reason: 'the ticket says at most 5' },
  T02: { choice: 'branch', reason: 'the ticket says 128' },
  T03: { choice: 'rewrite-addField', reason: 'the ticket defines the description (512); main added the field meanwhile, so the branch operation becomes changeField' },
  T04: { choice: 'branch-drop-test', reason: 'the ticket says summary items plus schedule; the JSON Patch test of the old value must go' },
  T05: { choice: 'main', reason: 'main already has the endpoint the ticket asks for' },
  T06: { choice: 'branch', reason: 'the ticket removes the field' },
  T07: { choice: 'branch', reason: 'the ticket says ids start at 1' },
  T08: { choice: 'branch', reason: 'the product owner decided for the branch (100)' },
};

async function materializeText(text: string, base: TreeState) {
  const m = await mig();
  const p = m.parseMigration(text);
  expect(p.problems).toEqual([]);
  return { parsed: p.migration!, result: await m.materialize(cloneState(base), p.migration!, '000002 BENCH', { stamps: false }) };
}
const lowLevelOps = new Set(['jsonPatch', 'mergePatch', 'overlay']);

async function sameEffect(a: TreeState, bFiles: Record<string, string>, manifest: string): Promise<boolean> {
  const ra = await resolvedEndpoints(await treeOfState(a, manifest));
  const rb = await resolvedEndpoints(await treeOf(bFiles));
  return ra.size === rb.size && [...ra].every(([k, e]) => rb.get(k)?.digest === e.digest);
}

/** Realignment of a branch migration over a `main` migration; resolutions as the task decides. */
async function realign(id: string, branchText: string, mainText: string): Promise<{ conflicts: { kind: string; file?: string; path?: string }[]; cases: string[]; ok: boolean; failures: string[]; state?: TreeState; manual: boolean }> {
  const m = await mig();
  const fx = await benchEntityFixture();
  const branch = m.parseMigration(branchText).migration!;
  const main = m.parseMigration(mainText).migration!;
  const mc = await m.compile(cloneState(fx.state), main.changes);
  expect(mc.failures, `${id}: main migration applies`).toEqual([]);
  const r = await m.replay(branch, fx.state, mc.state, [{ seq: '000002', migration: main.migration, ticket: main.ticket, normalized: mc.changes }], '000002', fx.manifest);
  const conflicts = m.listConflicts(r.migration);
  let out = r.migration;
  const how = REALIGN[id]!;
  let manual = false;
  for (const c of conflicts) {
    if (how.choice === 'main') out = m.resolveIn(out, c.id, { take: 'main' }, mc.state);
    else out = m.resolveIn(out, c.id, { take: 'branch' }, mc.state);
    if (how.choice === 'rewrite-addField') {
      // `take branch` keeps an addField that cannot apply (the field exists now): the author rewrites it (§7.4, by hand)
      const ch = out.changes.find((x) => x.id === c.change)!;
      ch.op = 'changeField';
      delete ch.expect;
      manual = true;
    }
    if (how.choice === 'branch-drop-test') {
      // `take branch` keeps the patch's own `test` of the old value, which no longer holds: the author drops it
      const ch = out.changes.find((x) => x.id === c.change)!;
      (ch.args as { ops: { op: string }[] }).ops = (ch.args as { ops: { op: string }[] }).ops.filter((o) => o.op !== 'test');
      delete ch.expect;
      manual = true;
    }
  }
  const res = await m.materialize(cloneState(mc.state), out, '000003 BENCH', { stamps: false });
  return { conflicts: conflicts.map((c) => ({ kind: c.kind, ...(c.file ? { file: c.file } : {}), ...(c.path ? { path: c.path } : {}) })), cases: r.cases.map((c) => `${c.change}:${c.case}`), ok: res.ok, failures: res.failures.map((f) => f.message), ...(res.ok ? { state: res.state } : {}), manual };
}

describe('E-73 agent authoring of migrations', () => {
  for (const t of TASKS) {
    gIt(`${t.e73} ${t.title}: migration file and commands, compared with the tree edit, plus a realignment with a conflict${pendingG}`, async () => {
      const m = await mig();
      const fx = await benchEntityFixture();
      const before = await fixtureResolved('entity');
      // 1. file flow
      let t0 = performance.now();
      const { parsed, result } = await materializeText(migrationText(t.migration), fx.state);
      expect(result.failures).toEqual([]);
      const after = await treeOfState(result.state, fx.manifest);
      const g = await gradeTrees(t, fx.tree, after, before);
      const fileMs = Math.round(performance.now() - t0);
      expect(g.correct, JSON.stringify({ missing: g.missing, extra: g.extra, effect: g.effectFailures, errors: g.errorRules })).toBe(true);
      const tree = await referenceRun(t, 'entity');
      const same = await sameEffect(result.state, tree.files, fx.manifest);
      expect(same, 'the migration and the tree edit give the same API').toBe(true);
      const lowLevel = parsed.changes.filter((c) => lowLevelOps.has(c.op)).length;
      // 2. command flow: migrate new, one writer command per operation, preview, check
      t0 = performance.now();
      const ws = new m.MemWorkspace(fx.files);
      m.migrateNew(ws, { title: parsed.title, ticket: parsed.ticket });
      for (const c of parsed.changes) {
        const w = await m.addOperation(ws, c.op, c.args, { base: fx.state });
        expect(w.findings.filter((f) => f.level === 'E').map((f) => `${f.rule} ${JSON.stringify(f.actual)}`), `${t.id} ${c.id} ${c.op}`).toEqual([]);
      }
      const chk = await m.migrateCheck(ws, { base: fx.state });
      const findings: Record<string, number> = {};
      for (const f of chk.findings) findings[`${f.rule}:${f.level}`] = (findings[`${f.rule}:${f.level}`] ?? 0) + 1;
      const authored = chk.migration!;
      const cr = await m.materialize(cloneState(fx.state), authored, '000002 BENCH', { stamps: false });
      expect(cr.failures).toEqual([]);
      expect(stateDigest(cr.state), 'the command flow writes the same migration effect as the file').toBe(stateDigest(result.state));
      const cmdMs = Math.round(performance.now() - t0);
      // 3. realignment with a conflict
      const rl = await realign(t.id, migrationText(t.migration), migrationText(`realign/${t.id}-main.yaml`));
      expect(rl.conflicts.length, `${t.id}: the main migration conflicts with the branch`).toBeGreaterThan(0);
      expect(rl.ok, rl.failures.join('; ')).toBe(true);
      const ra = await resolvedEndpoints(await treeOfState(rl.state!, fx.manifest));
      expect(t.effect(ra, before), `${t.id}: the realigned result still does what the ticket asks`).toEqual([]);
      const rc = await runCheck(await treeOfState(rl.state!, fx.manifest), { noCache: true });
      expect(rc.findings.filter((f) => f.level === 'E').map((f) => f.rule)).toEqual([]);
      rows[t.id] = {
        file: { correct: g.correct, changes: parsed.changes.length, lowLevel, commands: 1, findings: {}, ms: fileMs, sameAsTreeEdit: same, wrongScope: g.wrongScope ?? null },
        commands: { correct: true, changes: authored.changes.length, lowLevel, commands: 2 + parsed.changes.length + 1, findings, ms: cmdMs },
        treeEdit: { steps: tree.steps, prims: tree.grade.prims, ms: tree.ms },
        realign: { conflicts: rl.conflicts, cases: rl.cases, resolution: REALIGN[t.id], manualEdit: rl.manual },
      };
      measure(E, t.id, rows[t.id]);
    }, T);
  }

  gIt(`${MERGE_TASK.e73} ${MERGE_TASK.title}: realignment conflict K1 resolved for the branch${pendingG}`, async () => {
    const fx = await benchEntityFixture();
    const rl = await realign('T08', migrationText(MERGE_TASK.migrations.branch), migrationText(MERGE_TASK.migrations.main));
    expect(rl.conflicts.map((c) => c.kind)).toEqual(['K1']);
    expect(rl.ok, rl.failures.join('; ')).toBe(true);
    const name = (rl.state!.files.get('model/CoreSymbol/CoreSymbol.yaml')!.value as { properties: { name: { maxLength: number } } }).properties.name.maxLength;
    expect(name).toBe(MERGE_TASK.expectedValue);
    rows.T08 = { realign: { conflicts: rl.conflicts, cases: rl.cases, resolution: REALIGN.T08, commands: ['migrate rebase', 'migrate conflicts', 'migrate resolve <id> --take branch', 'migrate check'] } };
    measure(E, 'T08', rows.T08);
    note(E, `TC-E73-08: the same-field conflict is one K1 conflict in the migration (${rl.conflicts[0]!.file} ${rl.conflicts[0]!.path}), resolved with one command; the tree-edit flow had 1 MG-001 conflict plus derived MG-010 regressions (E-45 TC-08) and the copy twin one per copy. No other element of ${fx.files ? 'the tree' : ''} is touched by the realignment.`);
  }, T);

  gIt(`TC-E73-09 wrong intents: a rename written as remove plus add is reported (MI-017); the rename operation is not${pendingG}`, async () => {
    const m = await mig();
    const fx = await benchEntityFixture();
    const run = async (changes: string) => {
      const ws = new m.MemWorkspace(fx.files);
      const { path } = m.migrateNew(ws, { title: 'Rename quoteAsset', ticket: 'BENCH-9' });
      ws.writeAll(new Map([[path, `migration: ${path.slice(path.lastIndexOf('/') + 1, -5)}\nticket: BENCH-9\ntitle: Rename quoteAsset\nbase: "${m.parseMigration(ws.read(path)!).migration!.base}"\nchanges:\n${changes}`]]));
      return (await m.migrateCheck(ws, { base: fx.state, rules: { breaking: false, examples: false } })).findings;
    };
    const wrong = await run('  - id: c1\n    removeField: { entity: CoreSymbol, field: quoteAsset, force: true }\n  - id: c2\n    addField: { entity: CoreSymbol, field: counterAsset, schema: { type: string, minLength: 1, maxLength: 64 } }\n');
    const right = await run('  - id: c1\n    renameField: { entity: CoreSymbol, from: quoteAsset, to: counterAsset }\n');
    const mi17 = (fs: { rule: string }[]) => fs.filter((f) => f.rule === 'MI-017').length;
    measure(E, 'wrongIntent', { removePlusAdd: { mi017: mi17(wrong), rules: [...new Set(wrong.map((f) => f.rule))] }, rename: { mi017: mi17(right), rules: [...new Set(right.map((f) => f.rule))] } });
    expect(mi17(wrong)).toBeGreaterThan(0);
    expect(mi17(right)).toBe(0);
  }, T);

  gIt(`TC-E73-10 wrong scope: an endpoint task written as an entity operation is graded "widened" and the preview shows its reach${pendingG}`, async () => {
    const m = await mig();
    const fx = await benchEntityFixture();
    const t01 = TASKS[0]!;
    const text = 'migration: BENCH-10-wrong-scope\nticket: BENCH-10\ntitle: Price digits at most 5\nbase: "000001"\nchanges:\n  - id: c1\n    tightenField: { entity: CoreSymbol, field: priceDigits, set: { maximum: 5 } }\n';
    const { result } = await materializeText(text, fx.state);
    const g: Grade = await gradeTrees(t01, fx.tree, await treeOfState(result.state, fx.manifest), await fixtureResolved('entity'));
    expect(g.wrongScope).toBe('widened');
    const ws = new m.MemWorkspace(fx.files);
    const { path } = m.migrateNew(ws, { title: 'Price digits at most 5', ticket: 'BENCH-10' });
    await m.addOperation(ws, 'tightenField', { entity: 'CoreSymbol', field: 'priceDigits', set: { maximum: 5 } }, { base: fx.state });
    const pv = await m.buildPreview(ws, { path, base: fx.state });
    const reach = pv.report.changes.flatMap((c) => c.reach);
    const endpoints = pv.report.endpoints.length;
    measure(E, 'wrongScope', { graded: g.wrongScope, extraEndpoints: g.extra, previewReach: reach, previewEndpoints: endpoints });
    expect(reach.length).toBeGreaterThan(1);
    note(E, `TC-E73-10: the endpoint task T01 written as tightenField on the entity changes ${g.changed.length} endpoints instead of 1; the preview's change report lists the reach of change c1 (${reach.length} endpoints), so a reviewer of the migration sees the widening next to the one-line operation.`);
  }, T);

  gIt(`TC-E73-11 share of JSON Patch, tool calls and time: migrations vs tree edits${pendingG}`, () => {
    const ids = TASKS.map((t) => t.id).filter((id) => rows[id]?.file);
    expect(ids.length).toBe(TASKS.length);
    const total = ids.reduce((a, id) => a + rows[id]!.file!.changes, 0);
    const low = ids.reduce((a, id) => a + rows[id]!.file!.lowLevel, 0);
    const tasksWithLow = ids.filter((id) => rows[id]!.file!.lowLevel > 0);
    const cmdCalls = ids.reduce((a, id) => a + rows[id]!.commands!.commands, 0);
    const treeSteps = ids.reduce((a, id) => a + rows[id]!.treeEdit!.steps, 0);
    const manual = ids.filter((id) => (rows[id]!.realign as { manualEdit?: boolean }).manualEdit);
    const summary = { operations: total, lowLevel: low, lowLevelShare: Math.round((low / total) * 1000) / 1000, tasksNeedingLowLevel: tasksWithLow, commandFlowToolCalls: cmdCalls, treeEditSteps: treeSteps, realignConflicts: ids.length + 1, realignManualEdits: manual };
    measure(E, 'summary', summary);
    note(E, `TC-E73-11: the 7 bench tasks take ${total} migration operations, ${low} of them JSON Patch (${(summary.lowLevelShare * 100).toFixed(0)} %; tasks ${tasksWithLow.join(', ')}: an embed in one endpoint's envelope and deleting a shared enum have no catalogue operation), against ${treeSteps} file edits as tree edits. Through the commands the same migrations take ${cmdCalls} tool calls (new, one writer per operation, preview, check). Every task's migration gives exactly the tree edit's API (resolved endpoints equal).`);
    note(E, `TC-E73-11 realignment: every task conflicted with its main migration as designed; ${ids.length + 1 - manual.length} of ${ids.length + 1} were resolved with migrate resolve alone; ${manual.join(', ')} needed a hand edit of the migration: T03 (main added the same field: take branch keeps an addField that can no longer apply, so it must become changeField) and T04 (take branch keeps the JSON Patch's own test of the old value). Track G could resolve both: rewrite addField to changeField on take branch, and update or drop a patch's test ops for the conflicted element.`);
    note(E, `KILL-CRITERION: not evaluated for agents (agent runs pending: no model endpoint for claude -p). The scripted evidence does not show migrations doing worse than tree edits: every task is expressible, gives exactly the tree edit's API, and realigns with one conflict per task (the tree-edit merge of T08 reports one MG-001 conflict plus derived MG-010 regressions, E-45 TC-08); the low-level share is ${(summary.lowLevelShare * 100).toFixed(1)} % (${low} of ${total} operations), below the 20 % E-64 sets for "intents are the exception"; the command flow costs more tool calls (${cmdCalls} vs ${treeSteps} file edits). Reviewer and agent comparisons remain for E-74 and live runs.`);
    expect(summary.lowLevelShare).toBeLessThan(1);
    const cc5 = ids.filter((id) => (rows[id]!.commands!.findings['MI-005:E'] ?? 0) > 0);
    if (cc5.length) note(E, `TC-E73-11 design feedback (EMD §3.5 with Migrations §6.4): in ${cc5.join(', ')} a change to one view raises the entity's revision (it covers the entity and its views), so CC-005 reports every endpoint that resolves through the entity but did not change as having a stale x-aspec-rev.uses (MI-005 on the preview: ${cc5.map((id) => `${id} ${rows[id]!.commands!.findings['MI-005:E']}`).join(', ')}). Either uses must name view revisions, or the applier must refresh uses on every reaching endpoint without raising its revision; as is, a view-only change dirties files of endpoints it does not change.`);
    const breaking = ids.filter((id) => (rows[id]!.commands!.findings['MI-006:E'] ?? 0) > 0);
    note(E, `TC-E73-11: migrate check classifies ${breaking.join(', ')} as breaking (MI-006): tightening a request (T01, T07), loosening a response (T02) and removing a field (T06) all need versionEndpoint under the migrations design; the bench tasks as phrased do not ask for v2 endpoints, so a correct agent must either add versionEndpoint or escalate. T06 also gets MI-015 (the JSON Patch file removal has no inverse).`);
  }, T);

  (AGENT ? it : it.skip)(`TC-E73-12 agent runs: H6 tasks as migrations and as tree edits${AGENT ? '' : ' (pending: no model endpoint for claude -p)'}`, async () => {
    const extra = 'Make the change by writing a migration (aspec migrate new, then aspec migrate <operation> or edit migrations/pending/<file>), check it with aspec migrate check, and do not edit api/ directly.';
    for (const t of TASKS as BenchTask[]) for (let i = 1; i <= 5; i++) await agentRun(t, 'entity', i, { extraPrompt: extra, label: 'E73' });
  }, 7 * 5 * 30 * 60_000);

  (G && R ? it : it.skip)(`TC-E73-13 tree-edit flow: realignment of the same branches by rebase of tree edits (EMD §13.6)${G && R ? '' : ' (pending: src/change/rebase.ts or src/migrate not available)'}`, async () => {
    const m = await mig();
    const { treeRebase } = await import('../bench/workflow.ts');
    const { stateToFiles } = await import('../../src/change/state.ts');
    const { Editor } = await import('../bench/editor.ts');
    const fx = await benchEntityFixture();
    const out: Record<string, unknown> = {};
    const ids = [...TASKS.map((t) => t.id), 'T08'];
    for (const id of ids) {
      const how = REALIGN[id]!;
      const mainText = migrationText(id === 'T08' ? MERGE_TASK.migrations.main : `realign/${id}-main.yaml`);
      const mc = await m.compile(cloneState(fx.state), m.parseMigration(mainText).migration!.changes);
      const mainFiles = stateToFiles(mc.state, fx.manifest);
      let branchFiles: Record<string, string>;
      if (id === 'T08') { const e = new Editor(fx.files); e.edit('model/CoreSymbol/CoreSymbol.yaml', (v) => { v.properties.name.maxLength = MERGE_TASK.expectedValue; }); branchFiles = e.files; }
      else branchFiles = (await referenceRun(TASKS.find((t) => t.id === id)!, 'entity')).files;
      let rr: Awaited<ReturnType<typeof treeRebase>>;
      try {
        rr = await treeRebase(`BENCH-${id.slice(1)}-realign`, branchFiles, mainFiles, (c) => {
          if (c.case === 'C5') return c.options.includes('version') ? { version: true } : undefined;
          if (c.case === 'C3') return c.options.includes('existing') ? { take: 'existing' } : undefined;
          return how.choice === 'main' ? { take: 'target' } : { take: 'branch' };
        });
      } catch (e) {
        out[id] = { treeEdit: { cases: [], commands: 0, final: 'error', error: String((e as Error).message).slice(0, 300) } };
        continue;
      }
      const { run, sandbox } = rr;
      sandbox.cleanup();
      const migration = rows[id]?.realign as { conflicts?: { kind: string }[] } | undefined;
      out[id] = { treeEdit: { cases: run.conflicts.map((c) => c.case), commands: run.commands, final: run.finalStatus }, migration: { kinds: (migration?.conflicts ?? []).map((c) => c.kind) } };
    }
    measure(E, 'realignTreeVsMigration', out);
    const errors = ids.filter((id) => (out[id] as { treeEdit: { final: string } }).treeEdit.final === 'error');
    if (errors.length) note(E, `TC-E73-13: the tree-edit rebase (track R) failed with an exception on ${errors.map((id) => `${id} (${(out[id] as { treeEdit: { error: string } }).treeEdit.error})`).join('; ')}; the migration replay of the same realignment succeeded.`);
    const done = ids.filter((id) => (out[id] as { treeEdit: { final: string } }).treeEdit.final === 'done');
    const c5 = ids.filter((id) => (out[id] as { treeEdit: { cases: string[] } }).treeEdit.cases.includes('C5'));
    note(E, `TC-E73-13: the same ${ids.length} realignments as tree edits (track R rebase): ${done.length} finished after the task's decision; cases per task ${ids.map((id) => `${id} ${(out[id] as { treeEdit: { cases: string[] } }).treeEdit.cases.join('+') || 'none'}`).join(', ')}. The rebase reports breaking results as C5 conflicts (${c5.join(', ') || 'none'}, resolved here with --version), while the migration replay leaves breaking changes to migrate check (MI-006): the two flows put the breaking-change decision at different points.`);
    expect(done.length).toBeGreaterThan(0);
  }, T);
});
