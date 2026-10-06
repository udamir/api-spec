/**
 * E-45 agent operability (Entity-Model POC Tasks E-45; EMD §10.3; HLD §1, §5.6, §9.2).
 *
 * The H6 bench (poc/bench/) holds the tasks: the prose a person would write, the intended scope, the expected effect
 * on the resolved endpoints and scripted reference solutions on the entity tree and on its copy-based twin. Two kinds
 * of cases per task:
 * - reference run: the scripted solution, graded like an agent run (correct effect, no wrong-scope change, check
 *   clean), with the comparable metrics (edit steps, files touched, primitive changes, kinds of files touched, findings,
 *   time) and whether `review` lists every affected endpoint;
 * - agent run: `claude -p` with only the task prose, at least 5 runs per tree, graded the same way. Pending here: there
 *   is no model endpoint for `claude -p` in this environment (enable with E45_AGENT=1 where there is one).
 * TC-E45-09 to -12 (change workflow) need `version --auto` and `prepare` (track W/R) and `rebase` (track R).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TASKS, MERGE_TASK, WORKFLOW_TASKS, BENCH_DIR, migrationText, type BenchTask } from '../bench/tasks.ts';
import { referenceRun, fixtureOf, type Flow, type RunMetrics } from '../bench/run.ts';
import { gradeTrees, reviewCoverage, treeOf } from '../bench/grade.ts';
import { Editor } from '../bench/editor.ts';
import { mergeTaskRun, type MergeRun } from '../bench/merge.ts';
import { agentRun, summarize, type AgentResult } from '../bench/agent.ts';
import { parseMigration } from '../../src/migrate/file.ts';
import { canonicalJson } from '../../src/util/canon.ts';
import { measure, note, tempDir, rmDir, REPO_ROOT } from '../lib.ts';

const E = 'E-45';
const T = 600_000;
const AGENT = process.env.E45_AGENT === '1';
const AGENT_RUNS = Number(process.env.E45_AGENT_RUNS ?? 5);
const PENDING_AGENT = ' (pending: no model endpoint for claude -p)';
const agentIt = AGENT ? it : it.skip;
const has = (rel: string) => existsSync(join(REPO_ROOT, rel));

const refs = new Map<string, RunMetrics>();
const agentResults: AgentResult[] = [];
const merges: MergeRun[] = [];
let scratch = '';

async function ref(task: BenchTask, flow: Flow): Promise<RunMetrics> {
  const k = `${task.id}/${flow}`;
  let r = refs.get(k);
  if (!r) { r = await referenceRun(task, flow); refs.set(k, r); }
  return r;
}
const row = (r: RunMetrics) => ({ correct: r.grade.correct, steps: r.steps, filesTouched: r.filesTouched, prims: r.grade.prims, kinds: Object.keys(r.grade.locus), findings: r.grade.findings, wrongScope: r.grade.wrongScope ?? null, ms: r.ms });

beforeAll(() => { scratch = tempDir('e45-'); });
afterAll(() => {
  rmDir(scratch);
  const all = [...refs.values()];
  const by = (flow: Flow) => all.filter((r) => r.flow === flow);
  const agg = (rs: RunMetrics[]) => ({ tasks: rs.length, correct: rs.filter((r) => r.grade.correct).length, wrongScope: rs.filter((r) => r.grade.wrongScope).length, steps: rs.reduce((a, r) => a + r.steps, 0), filesTouched: rs.reduce((a, r) => a + r.filesTouched, 0), prims: rs.reduce((a, r) => a + r.grade.prims, 0) });
  if (all.length) {
    const e = agg(by('entity'));
    const c = agg(by('copy'));
    measure(E, 'referenceSummary', { entity: e, copy: c, merge: merges });
    note(E, `Scripted reference runs, tasks T01-T07: entity tree ${e.correct}/${e.tasks} correct, ${e.steps} edit steps, ${e.filesTouched} files, ${e.prims} primitive changes; copy twin ${c.correct}/${c.tasks} correct, ${c.steps} steps, ${c.filesTouched} files, ${c.prims} primitive changes. The entity tree needs fewer edits for concept changes (T02: 1 file vs one per copy; T06: 5 vs 7 files and 5 vs 15 primitives) and slightly more for "this endpoint only" changes that a shared view would otherwise widen (T03 needs a new view plus exclusions in two views; T04 an inline projection in the envelope).`);
  }
  if (agentResults.length) measure(E, 'agentSummary', { entity: summarize(agentResults.filter((r) => r.flow === 'entity')), copy: summarize(agentResults.filter((r) => r.flow === 'copy')) });
  note(E, AGENT ? 'Agent runs executed (E45_AGENT=1).' : 'KILL-CRITERION: not evaluated. The kill criterion ("agents frequently change the entity when one endpoint was meant") needs live agent runs; claude -p has no model endpoint here, so every agent case is pending. The bench grades agent runs automatically (poc/bench/agent.ts: same effect checks, wrong-scope detection as "widened" for endpoint tasks and "narrowed" for concept tasks, proven by the negative controls in the H6 case); run with E45_AGENT=1 and E45_AGENT_RUNS=5 where a model is reachable.');
});

describe('E-45 agent operability', () => {
  it('H6 bench: tasks, reference solutions, expected diffs and migrations are consistent; wrong-scope controls are detected', async () => {
    expect(TASKS.map((t) => t.id)).toEqual(['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07']);
    const update = process.env.BENCH_UPDATE === '1';
    const dir = join(BENCH_DIR, 'expected');
    mkdirSync(dir, { recursive: true });
    for (const t of TASKS) {
      for (const flow of ['entity', 'copy'] as const) {
        const r = await ref(t, flow);
        expect(r.grade.correct, `${t.id} ${flow}: ${JSON.stringify({ missing: r.grade.missing, extra: r.grade.extra, effect: r.grade.effectFailures, errors: r.grade.errorRules })}`).toBe(true);
      }
      // the expected tree diff of the entity flow (primitive changes by identity path) is a committed bench artefact
      const diff = (await ref(t, 'entity')).grade.diff;
      const file = join(dir, `${t.id}.entity.json`);
      const text = JSON.stringify(JSON.parse(canonicalJson(diff)), null, 2) + '\n';
      if (update || !existsSync(file)) writeFileSync(file, text);
      expect(readFileSync(file, 'utf8'), `${t.id}: expected tree diff changed (BENCH_UPDATE=1 regenerates)`).toBe(text);
      // the expected migration parses (track G's parser) and names only catalogue operations
      const m = parseMigration(migrationText(t.migration));
      expect(m.problems, `${t.migration}`).toEqual([]);
    }
    for (const f of [MERGE_TASK.migrations.main, MERGE_TASK.migrations.branch]) expect(parseMigration(migrationText(f)).problems).toEqual([]);
    // negative controls: an endpoint task applied to the entity is "widened"; a concept task applied to one endpoint is "narrowed"
    const fx = await fixtureOf('entity');
    const t01 = TASKS[0]!;
    const wide = new Editor(fx.files);
    wide.edit('model/CoreSymbol/CoreSymbol.yaml', (v) => { v.properties.priceDigits.maximum = 5; });
    const g1 = await gradeTrees(t01, fx.tree, await treeOf(wide.files));
    expect(g1.wrongScope).toBe('widened');
    expect(g1.correct).toBe(false);
    const t02 = TASKS[1]!;
    const narrow = new Editor(fx.files);
    narrow.edit('model/CoreSymbol/views/read.yaml', (v) => { v.allOf[1].properties.name = { maxLength: 128 }; });
    const g2 = await gradeTrees(t02, fx.tree, await treeOf(narrow.files));
    expect(g2.correct).toBe(false);
    measure(E, 'negativeControls', { t01AsEntityChange: { wrongScope: g1.wrongScope, extra: g1.extra }, t02AsViewOverride: { wrongScope: g2.wrongScope ?? null, missing: g2.missing, effect: g2.effectFailures, errors: g2.errorRules } });
    note(E, `H6 negative controls: T01 done as an entity change widens the effect to ${g1.extra.length} more endpoints (graded "widened"); T02 done as a loosening in the read view is rejected (${g2.wrongScope ? `graded "${g2.wrongScope}"` : 'not a wrong-scope grade'}; ${g2.errorRules.length ? `check errors ${g2.errorRules.join(', ')}` : 'no check error'}; ${g2.missing.length} expected endpoints unchanged): allOf cannot loosen, so the entity stays at 64 and the override only adds a contradiction.`);
  }, T);

  for (const t of TASKS) {
    it(`${t.e45} reference run: ${t.title} (entity tree and copy twin)`, async () => {
      const e = await ref(t, 'entity');
      const c = await ref(t, 'copy');
      expect(e.grade.correct).toBe(true);
      expect(c.grade.correct).toBe(true);
      expect(e.grade.wrongScope).toBeUndefined();
      const fx = await fixtureOf('entity');
      const cov = await reviewCoverage(fx.files, e.files, [...t.expect.changed, ...t.expect.added]);
      const cfx = await fixtureOf('copy');
      const ccov = await reviewCoverage(cfx.files, c.files, [...t.expect.changed, ...t.expect.added]);
      measure(E, `${t.id}`, { intent: t.intent, breaking: t.breaking ?? false, expect: t.expect, entity: row(e), copy: row(c), reviewEntity: { missing: cov.missing, extra: cov.extra, ms: cov.ms }, reviewCopy: { missing: ccov.missing, extra: ccov.extra, ms: ccov.ms } });
      expect(cov.missing, 'review on the entity tree lists every affected endpoint').toEqual([]);
      expect(ccov.missing, 'review on the copy twin lists every affected endpoint').toEqual([]);
    }, T);
    agentIt(`${t.e45} agent runs: ${t.title} (${AGENT_RUNS} runs per tree)${AGENT ? '' : PENDING_AGENT}`, async () => {
      for (const flow of ['entity', 'copy'] as const) for (let i = 1; i <= AGENT_RUNS; i++) agentResults.push(await agentRun(t, flow, i));
      const mine = agentResults.filter((r) => r.task === t.id);
      measure(E, `${t.id}Agent`, { entity: summarize(mine.filter((r) => r.flow === 'entity')), copy: summarize(mine.filter((r) => r.flow === 'copy')) });
      expect(mine.length).toBe(2 * AGENT_RUNS);
    }, 2 * AGENT_RUNS * 30 * 60_000);
  }

  it(`${MERGE_TASK.e45} reference run: ${MERGE_TASK.title} (entity tree and copy twin)`, async () => {
    const { buildMergeDriver } = await import('../../build.mjs' as string) as { buildMergeDriver: (out?: string) => Promise<string> };
    const driver = await buildMergeDriver(join(scratch, 'aspec-merge-file.mjs'));
    for (const flow of ['entity', 'copy'] as const) {
      const { run, sandbox } = await mergeTaskRun(flow, driver);
      sandbox.cleanup();
      merges.push(run);
      expect(run.gitMergeExit).not.toBe(0);
      expect(run.openAfter).toBe(0);
      expect(run.checkErrors).toEqual([]);
      expect(run.resolvedValue.every((v) => v === MERGE_TASK.expectedValue), JSON.stringify(run.resolvedValue)).toBe(true);
    }
    const [e, c] = merges;
    measure(E, 'T08', { entity: e, copy: c });
    expect(e!.valueConflicts).toBe(1);
    note(E, `TC-E45-08 merge conflict on the same field: entity tree ${e!.valueConflicts} value conflict (the entity's name limit) plus ${e!.regressions} MG-010 regressions that only follow from it (every view of the conflicted entity reports ME-007 while its file holds markers), ${e!.commands} aspec commands to finish; copy twin ${c!.valueConflicts} value conflicts (one per copy, ${c!.groups} copy group), ${c!.commands} commands. For an agent the entity tree has one decision instead of ${c!.valueConflicts}, but the ${e!.regressions} derived regressions look like separate decisions: an agent following the report would be asked to decide them (see the E-50 TC-06 note).`);
  }, T);
  it.skip(`${MERGE_TASK.e45} agent runs: ${MERGE_TASK.title} (pending: no model endpoint for claude -p; the agent variant starts from mergeTaskRun's sandbox after git merge, as v1.8 E-31 TC-04)`, () => { /* agent run */ });

  for (const w of WORKFLOW_TASKS) {
    const missing = w.needs.filter((m) => !has(m));
    if (w.tc === 'TC-E45-09' && !missing.length) {
      it(`${w.tc} reference run: ${w.title}`, async () => {
        const { breakingTicketRun } = await import('../bench/workflow.ts');
        const { run, sandbox } = await breakingTicketRun();
        sandbox.cleanup();
        measure(E, 'T09', run);
        expect(run.breaking).toEqual(['PUT /api/v1/core/symbols/{symbol_id}']);
        expect(run.versioned.map((x) => x.to)).toEqual(['PUT /api/v2/core/symbols/{symbol_id}']);
        expect(run.v1Unchanged, 'v1 resolves exactly as before').toBe(true);
        expect(run.v2Requires, 'v2 carries the ticket\'s change').toBe(true);
        expect(run.prepareStatus, run.prepareFindings.join(', ')).toBe('prepared');
        note(E, `TC-E45-09 reference: the breaking ticket (name required in updates) takes ${run.commands.length} steps (${run.commands.join('; ')}); version --auto finds ${run.breaking.length} breaking endpoint and copies it to v2, v1 resolves unchanged, prepare stamps ${run.stamped} elements with no finding (${run.ms} ms).`);
      }, T);
    }
    if (w.tc !== 'TC-E45-09' && !missing.length) {
      it(`${w.tc} reference run: ${w.title}`, async () => {
        const { treeRebase } = await import('../bench/workflow.ts');
        const fx = await fixtureOf('entity');
        const doc = (d: string) => { const e = new Editor(fx.files); e.edit('model/CoreSymbol/CoreSymbol.yaml', (v) => { v.properties.name.description = d; }); return e.files; };
        const limit = (n: number) => { const e = new Editor(fx.files); e.edit('model/CoreSymbol/CoreSymbol.yaml', (v) => { v.properties.name.maxLength = n; }); return e.files; };
        if (w.tc === 'TC-E45-10') {
          // the target moved (symbol names up to 128); the ticket adds the clone endpoint: no element in common
          const { run, sandbox } = await treeRebase('LB-202-clone', (await ref(TASKS[4]!, 'entity')).files, (await ref(TASKS[1]!, 'entity')).files, () => undefined);
          sandbox.cleanup();
          measure(E, 'T10', run);
          expect(run.conflicts).toEqual([]);
          expect(run.finalStatus).toBe('done');
        } else if (w.tc === 'TC-E45-11') {
          const ticket = 'Unique per tenant, case-insensitive; shown in every symbol list';
          const { run, sandbox } = await treeRebase('LB-203-name-doc', doc(ticket), doc('Unique per tenant'), (c) => (c.case === 'C1' && /name\/description$/.test(c.path ?? '') ? { take: 'branch' } : undefined));
          const after = sandbox.read('api/model/CoreSymbol/CoreSymbol.yaml');
          sandbox.cleanup();
          measure(E, 'T11', run);
          expect(run.conflicts.map((c) => c.case)).toEqual(['C1']);
          expect(run.finalStatus).toBe('done');
          expect(after).toContain(ticket);
        } else {
          // the ticket says nothing about main's 128: the conflict is labelled for a person, not guessed
          const r = await import('../../src/change/rebase.ts');
          const { withEnv } = await import('../../test/harness/gitSandbox.ts');
          const { run, sandbox } = await treeRebase('LB-204-name-100', limit(100), limit(128), () => ({ label: 'needs-decision' }));
          try {
            expect(run.finalStatus).toBe('conflicts');
            expect(run.labelled.length).toBe(run.conflicts.length);
            expect(run.decisions).toEqual([]);
            const status = JSON.parse(await withEnv(sandbox.env, () => r.rebaseStatus(sandbox.dir, 'json'))) as { open?: { labels?: string[] }[] };
            expect((status.open ?? []).every((c) => (c.labels ?? []).includes('needs-decision'))).toBe(true);
            // the person's answer (keep main's 128) is applied and the rebase finishes
            for (const id of run.labelled) expect((await withEnv(sandbox.env, () => r.rebaseResolve(sandbox.dir, id, { take: 'target' }, 'person'))).ok).toBe(true);
            const done = await withEnv(sandbox.env, () => r.rebaseContinue(sandbox.dir, { by: 'person' }));
            measure(E, 'T12', { ...run, afterPerson: done.status });
            expect(done.status).toBe('done');
          } finally { sandbox.cleanup(); }
        }
      }, T);
    }
    const pending = missing.length ? ` (pending: ${missing.join(', ')} not available)` : PENDING_AGENT;
    it.skip(`${w.tc} ${w.title}${!missing.length ? ' agent runs' : ''}${pending}`, () => { /* needs the change workflow modules and an agent */ });
  }
});
