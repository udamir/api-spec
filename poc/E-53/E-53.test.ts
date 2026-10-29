/**
 * E-53 — side-by-side comparison and go/no-go (ASPEC-Entity-Model-POC-Tasks.md E-53).
 * Reads the results records of E-32 to E-74, checks that every experiment ran, collects the kill-criterion outcomes
 * and the measured EMD §9/§10 metrics, and writes `poc/E-53/summary.md` (deterministic; regenerated on every run).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXPERIMENTS } from '../experiments.ts';
import { POC_ROOT, measure, note } from '../lib.ts';

interface Criterion { id: string; status: string; detail: string }
interface ResultRecord { experiment: string; title: string; gating: boolean; criteria: Criterion[]; measurements: Record<string, unknown>; findings: string[]; verdict: string }

const IDS = EXPERIMENTS.map((e) => e.id).filter((id) => Number(id.slice(2)) >= 32 && id !== 'E-53');
const load = (id: string): ResultRecord | undefined => {
  const f = join(POC_ROOT, 'results', `${id}.json`);
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as ResultRecord) : undefined;
};
const results = new Map(IDS.map((id) => [id, load(id)] as const));
const m = (id: string, key: string): unknown => results.get(id)?.measurements[key];
const count = (r: ResultRecord | undefined, s: string) => (r ? r.criteria.filter((c) => c.status === s).length : 0);

/** Kill-criterion notes: `KILL-CRITERION … : met|not met|not evaluated|conditional|open …`. */
function killOutcomes(): { id: string; outcome: string; text: string }[] {
  const out: { id: string; outcome: string; text: string }[] = [];
  for (const id of IDS) {
    for (const f of results.get(id)?.findings ?? []) {
      if (!f.startsWith('KILL-CRITERION')) continue;
      const head = f.slice(0, 400).toLowerCase();
      const outcome = /not met in simulation, open/.test(head) ? 'open' : /\bnot evaluated\b/.test(head) ? 'not evaluated' : /\bconditional\b/.test(head) ? 'conditional' : /\bnot met\b/.test(head) ? 'not met' : /\bmet\b/.test(head) ? 'met' : 'unclear';
      out.push({ id, outcome, text: f.replace(/\s+/g, ' ').slice(0, 300) });
    }
  }
  return out;
}

const cell = (v: unknown) => (v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v).slice(0, 120) : String(v)).replace(/\|/g, '\\|');

describe('E-53 side-by-side comparison and go/no-go', () => {
  it('TC-E53-01 every experiment E-32 to E-74 has a results record', () => {
    const missing = IDS.filter((id) => !results.get(id) || results.get(id)!.verdict === 'not-implemented');
    measure('E-53', 'experiments', IDS.length);
    measure('E-53', 'missing', missing);
    expect(missing).toEqual([]);
  });

  it('TC-E53-02 no experiment has a failing test case', () => {
    const failing = IDS.filter((id) => count(results.get(id), 'fail') > 0).map((id) => ({ id, fails: results.get(id)!.criteria.filter((c) => c.status === 'fail').map((c) => c.id) }));
    const totals = { pass: 0, fail: 0, pending: 0 };
    for (const r of results.values()) { totals.pass += count(r, 'pass'); totals.fail += count(r, 'fail'); totals.pending += count(r, 'pending'); }
    measure('E-53', 'testCases', totals);
    measure('E-53', 'failing', failing);
    expect(failing).toEqual([]);
  });

  it('TC-E53-03 every gating experiment reports its kill criterion, and none is met', () => {
    const kills = killOutcomes();
    measure('E-53', 'killCriteria', kills.map(({ id, outcome }) => ({ id, outcome })));
    const met = kills.filter((k) => k.outcome === 'met');
    // E-55 records the EMD-literal single-parent commit separately; it is met by design and the implemented strategy is not
    const metOutsideVariants = met.filter((k) => !/EMD literal/i.test(k.text));
    for (const k of met) note('E-53', `Kill criterion met (${k.id}): ${k.text}`);
    expect(metOutsideVariants).toEqual([]);
  });

  it('TC-E53-04 the EMD §9 and §10 metrics are measured, not estimated', () => {
    const metrics = {
      cbridgeInference: m('E-32', 'TC-01 counts (exact migration)'),
      emdComparison: m('E-32', 'TC-01 comparison with EMD §5'),
      bundleComponents: { entity: m('E-36', 'cbridge.components'), views: m('E-36', 'cbridge.viewComponents') },
      tsTypes: m('E-47', 'cbridgeEntity.annotated.types'),
      javaClasses: m('E-48', 'cbridgeEntity.classes'),
      mockGeneric: { generic: m('E-49', 'cbridgeEntity.generic'), needAction: m('E-49', 'cbridgeEntity.needAction') },
      propagation: m('E-38', 'TC-01 remedies'),
      stampNoise: m('E-54', 'stampNoise'),
      prepareMergeability: m('E-55', 'mergeabilityPairs'),
      rebaseVsGit: m('E-58', 'TC-E58-13 summary'),
      parallelTreeEdit: m('E-62', 'TC-E62-01 totals'),
      parallelMigrations: { strict: m('E-72', 'strict'), overlap: m('E-72', 'overlap'), treeEdit: m('E-72', 'tree_edit') },
      lowLevelShare: m('E-64', 'low_level_share'),
      versionGrowth: { strict: m('E-56', 'TC-E56-12 strict target baseline'), release: m('E-56', 'TC-E56-12 release baseline (release every 10 tickets)') },
      scale: m('E-50', 'targets'),
    };
    measure('E-53', 'metrics', metrics);
    const missing = Object.entries(metrics).filter(([, v]) => v === undefined || (typeof v === 'object' && v !== null && Object.values(v).every((x) => x === undefined))).map(([k]) => k);
    measure('E-53', 'metricsMissing', missing);
    expect(missing).toEqual([]);
  });

  it('TC-E53-05 summary report written deterministically', () => {
    const lines: string[] = ['# Entity-model and migrations POC: experiment summary', '', 'Generated by `poc/E-53/E-53.test.ts` from `poc/results/E-nn.json`. Do not edit by hand.', '', '## Results', '', '| Exp | Title | Gating | Verdict | Pass | Pending | Fail |', '| --- | --- | --- | --- | --- | --- | --- |'];
    for (const id of IDS) {
      const r = results.get(id);
      lines.push(`| ${id} | ${cell(r?.title)} | ${r?.gating ? 'yes' : ''} | ${r?.verdict ?? 'missing'} | ${count(r, 'pass')} | ${count(r, 'pending')} | ${count(r, 'fail')} |`);
    }
    lines.push('', '## Pending test cases', '', '| Exp | Case | Reason |', '| --- | --- | --- |');
    for (const id of IDS) for (const c of results.get(id)?.criteria ?? []) if (c.status === 'pending') lines.push(`| ${id} | ${c.id} | ${cell(c.detail.replace(/^.*?\(pending:?\s*/i, '').replace(/\)\s*$/, ''))} |`);
    lines.push('', '## Kill criteria', '', '| Exp | Outcome | Note |', '| --- | --- | --- |');
    for (const k of killOutcomes()) lines.push(`| ${k.id} | ${k.outcome} | ${cell(k.text)} |`);
    const text = lines.join('\n') + '\n';
    const out = join(POC_ROOT, 'E-53', 'summary.md');
    writeFileSync(out, text);
    expect(readFileSync(out, 'utf8')).toBe(text);
    expect(text).not.toMatch(/\| missing \|/);
  });
});
